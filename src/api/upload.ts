import { createHash } from 'node:crypto';
import type { ClientBase } from 'pg';
import { effectiveDateOf, loadExtracted, type LoadOptions } from '../import/load.ts';
import type { Extracted, Markup } from '../import/types.ts';
import { nameKey } from '../import/values.ts';
import { requireSession } from './auth.ts';
import { checkFile } from './file-input.ts';
import { ApiError, readJson, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import { pacificToday } from './today.ts';
import type { Known, LoadAnswer, ReviewIssue } from './types.ts';

const SHA256 = /^[0-9a-f]{64}$/;
/** A runbook is about 1 MB as JSON. Netlify accepts 6 MB. */
const LONGEST = 3_500_000;
/** New versions that one driver can send in a day. */
const MAX_A_DAY = 15;
/** How many days ahead a file from a driver can be. A date further away was misread. */
const AHEAD = { markup: 7, board: 14, runbook: 150, seniority: 150 };
/** The part of the drivers that a list from a driver must share with the list closest to it in time. */
const SAME_DRIVERS = 0.7;

const hash = (...parts: string[]) => parts.reduce((h, part) => h.update(part), createHash('sha256')).digest('hex');

/** The version of the same file and day as `f` that drivers see. */
const LIVE = `(SELECT l.id FROM source_file l WHERE l.kind = f.kind AND l.effective_date = f.effective_date AND l.confirmed_at IS NOT NULL ORDER BY l.confirmed_at DESC, l.id DESC LIMIT 1)`;

/**
 * `made_from` of a driver's file is only what the browser said. Once the coordinator has removed such a file, it does
 * not count, so that a wrong one cannot keep the real file away.
 */
const MADE_FROM_COUNTS = '(f.uploaded_by IS NULL OR f.confirmed_at IS NOT NULL OR NOT f.checked)';

/**
 * Whether a PDF is already here, so that the browser need not read it. The coordinator gets a file only if it, or what
 * was corrected from it, is what drivers see, because an older or removed version can be brought back by sending it.
 */
export const known: Handler = async (request, url): Promise<Known> => {
  const { role } = requireSession(request);
  const sha256 = url.searchParams.get('sha256') ?? '';
  if (!SHA256.test(sha256)) throw new ApiError(400, 'Choose the file again.');
  return withDb(async (db) => {
    const found = (await db.query<Omit<NonNullable<Known['file']>, 'at'> & { at: Date }>(
      `SELECT f.kind, f.effective_date::text AS day, coalesce(l.confirmed_at, f.imported_at) AS at, coalesce(l.checked, f.checked) AS checked
       FROM source_file f LEFT JOIN source_file l ON l.id = ${LIVE}
       WHERE (f.sha256 = $1 OR (f.made_from = $1 AND ${MADE_FROM_COUNTS})) AND ($2 OR l.id = f.id OR l.made_from = f.sha256)
       ORDER BY f.confirmed_at DESC NULLS LAST LIMIT 1`, [sha256, role === 'driver'])).rows[0];
    return { file: found ? { ...found, at: found.at.toISOString() } : null };
  });
};

/**
 * Stores what a browser has read from a PDF: `{ sha256, data }`, where `sha256` is the fingerprint of the PDF or of the
 * stored version that was corrected. With `?check=1` nothing is stored, and the answer is what to compare with the paper.
 */
export const upload: Handler = async (request, url) => {
  const session = requireSession(request);
  const { sha256, data: sent } = await readJson(request, LONGEST);
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) throw new ApiError(400, 'Choose the file again.');
  const data = checkFile(sent);
  return withDb(async (db) => {
    if (url.searchParams.get('check') === '1') return { issues: data.kind === 'markup' ? await compareWithBook(db, data) : [] };
    await belongsToSignup(db, data);
    return session.role === 'coordinator' ? fromCoordinator(db, data, sha256) : fromDriver(db, data, sha256, session.driverId);
  });
};

/**
 * The coordinator has the last word: this version becomes the one that drivers see, also if it was here before.
 * The fingerprint of a scan covers the corrections, so correcting the same scan again makes a new version.
 */
async function fromCoordinator(db: ClientBase, data: Extracted, from: string): Promise<LoadAnswer> {
  const isText = data.kind === 'runbook' || data.kind === 'seniority';
  const sha256 = isText ? from : hash(from, JSON.stringify({ ...data, issues: [] }));
  const answer = await store(db, data, sha256, { confirm: true, madeFrom: from });
  if (answer.result === 'known') {
    // The version that counts already keeps its time. An older or removed one comes back.
    const back = await db.query(`UPDATE source_file f SET confirmed_at = clock_timestamp(), checked = true WHERE sha256 = $1 AND (NOT checked OR id IS DISTINCT FROM ${LIVE})`, [sha256]);
    if (!back.rowCount) return answer;
    answer.result = 'live';
  }
  // The version that was corrected needs no answer any more. If its date was wrong, it must not stay on that day.
  await db.query(`UPDATE source_file SET checked = true, confirmed_at = CASE WHEN effective_date = $2 THEN confirmed_at END
    WHERE sha256 = $1 AND sha256 <> $3 AND NOT checked`, [from, effectiveDateOf(data), sha256]);
  return answer;
}

/**
 * A file from a driver counts at once, unless the coordinator has already checked one for the same day. The fingerprint
 * is made here from what was read and not from what the browser says, so nobody can pass something off as a known file.
 * The one it claims is only used to see that there is nothing to do.
 */
async function fromDriver(db: ClientBase, data: Extracted, claimed: string, driverId: string): Promise<LoadAnswer> {
  const sha256 = hash(JSON.stringify({ ...data, issues: [] }));
  const day = effectiveDateOf(data);
  // The third one is how a scan from before drivers could upload was stored, if the coordinator had nothing to correct.
  const known = await db.query(`SELECT FROM source_file f WHERE sha256 IN ($1, $2, $3) OR (made_from = $2 AND ${MADE_FROM_COUNTS})`,
    [sha256, claimed, hash(claimed, JSON.stringify({ ...data, issues: [] }))]);
  if (known.rowCount) return { result: 'known', kind: data.kind, day, issues: [] };

  const last = pacificToday(new Date(Date.now() + AHEAD[data.kind] * 86_400_000));
  if (day > last) throw new ApiError(422, `The date was read as ${day}, which is too far ahead. If that is right, ask the coordinator to upload the file.`);
  const today = await db.query(`SELECT FROM source_file WHERE uploaded_by = $1 AND imported_at > now() - interval '1 day'`, [driverId]);
  if (today.rowCount! >= MAX_A_DAY) throw new ApiError(429, 'You have sent many files today. Try again tomorrow, or ask the coordinator.');
  if (data.kind === 'seniority') await looksLikeOurs(db, data.entries.map((e) => e.name), day);
  return store(db, data, sha256, { confirm: true, checked: false, uploadedBy: driverId, madeFrom: claimed });
}

async function store(db: ClientBase, data: Extracted, sha256: string, options: LoadOptions): Promise<LoadAnswer> {
  const { sourceFileId, created, confirmed } = await loadExtracted(db, data, sha256, options);
  const issues = await db.query<ReviewIssue>(
    `SELECT location AS "where", message, 'review' AS severity FROM import_issue WHERE source_file_id = $1 ORDER BY seq`, [sourceFileId]);
  return { result: !created ? 'known' : confirmed ? 'live' : 'waiting', kind: data.kind, day: effectiveDateOf(data), issues: issues.rows };
}

/** Everything belongs to a shake-up, and drivers would never see a scan without one. */
async function belongsToSignup(db: ClientBase, data: Extracted) {
  if (data.kind === 'runbook' || data.kind === 'seniority') return;
  const day = effectiveDateOf(data);
  if (!(await db.query('SELECT FROM signup_on($1)', [day])).rowCount) {
    throw new ApiError(422, `No shake-up covers ${day}. Check the date, or upload the runbook of that shake-up first.`);
  }
}

/** The seniority list decides who can log in, so one from a driver must have mostly the same people as the list next to it. */
async function looksLikeOurs(db: ClientBase, names: string[], day: string) {
  const near = await db.query<{ name: string }>(
    `SELECT d.name FROM driver_bid b JOIN driver d ON d.id = b.driver_id WHERE b.source_file_id = (
       SELECT id FROM source_file WHERE kind = 'seniority' AND confirmed_at IS NOT NULL
       ORDER BY abs(effective_date - $1::date), effective_date DESC, confirmed_at DESC LIMIT 1)`, [day]);
  const ours = new Set(near.rows.map((r) => nameKey(r.name)));
  const same = names.filter((n) => ours.has(nameKey(n))).length;
  if (same < SAME_DRIVERS * Math.max(ours.size, names.length)) {
    throw new ApiError(422, 'This seniority list is very different from the one before. Only the coordinator can upload it.');
  }
}

/** Open runs that the book does not have, or has with other times. Both can be right, so a person looks at them. */
async function compareWithBook(db: ClientBase, markup: Markup): Promise<ReviewIssue[]> {
  const book = await db.query<{ run_no: number; start_min: number; end_min: number; start_division: number; end_division: number }>(
    `SELECT r.run_no, r.start_min, r.end_min, r.start_division, r.end_division
     FROM service_on($1) s JOIN run_day r ON r.signup_id = s.signup_id AND r.day_type = s.day_type`, [markup.serviceDate]);
  if (!book.rowCount) return [{ severity: 'review', where: 'mark-up', message: 'No runbook covers this day, so the open runs could not be compared' }];
  const byRun = new Map(book.rows.map((r) => [r.run_no, r]));
  return markup.openRuns.flatMap((o): ReviewIssue[] => {
    const r = byRun.get(o.run);
    const where = `run ${o.run}`;
    if (!r) return [{ severity: 'review', where, message: 'Not in the runbook for this day' }];
    const same = r.start_min === o.start && r.end_min === o.end && r.start_division === o.fromDivision && r.end_division === o.toDivision;
    return same ? [] : [{ severity: 'review', where, message: 'Times or divisions differ from the runbook' }];
  });
}
