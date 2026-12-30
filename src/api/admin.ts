import { createHash } from 'node:crypto';
import type { ClientBase } from 'pg';
import { migrate } from '../import/db.ts';
import { effectiveDateOf, loadExtracted } from '../import/load.ts';
import type { Extracted } from '../import/types.ts';
import { requireCoordinator } from './auth.ts';
import { ApiError, isIsoDate, readJson, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import { checkScan } from './scan-input.ts';
import type { LoadedFile, NameMatch, ReviewIssue, Signup } from './types.ts';

const SHA256 = /^[0-9a-f]{64}$/;

/** What loading a confirmed file answers. */
export interface LoadAnswer { created: boolean; kind: Extracted['kind']; day: string; issues: ReviewIssue[] }

export async function store(db: ClientBase, data: Extracted, sha256: string): Promise<LoadAnswer> {
  const result = await loadExtracted(db, data, sha256, { confirm: true });
  const issues = await db.query<ReviewIssue>(
    `SELECT location AS "where", message, 'review' AS severity FROM import_issue WHERE source_file_id = $1 ORDER BY seq`, [result.sourceFileId]);
  return { created: result.created, kind: data.kind, day: effectiveDateOf(data), issues: issues.rows };
}

/**
 * Stores a scan after the coordinator corrected and confirmed it. The stored fingerprint covers the PDF and the
 * corrections: sending the same thing twice changes nothing, and a later correction of the same PDF is a new version.
 */
export const confirmScan: Handler = async (request) => {
  requireCoordinator(request);
  const body = await readJson(request);
  if (typeof body.sha256 !== 'string' || !SHA256.test(body.sha256)) throw new ApiError(400, 'Upload the scan first.');
  const data = checkScan(body.data);
  const sha256 = createHash('sha256').update(body.sha256).update(JSON.stringify(data)).digest('hex');
  return withDb(async (db) => {
    // Drivers would never see it, because everything belongs to a shake-up.
    const day = effectiveDateOf(data);
    if (!(await db.query('SELECT FROM signup_on($1)', [day])).rowCount) {
      throw new ApiError(422, `No shake-up covers ${day}. Check the date, or upload the runbook of that shake-up first.`);
    }
    const answer = await store(db, data, sha256);
    // Confirming an earlier version again must bring it back, so it becomes the newest one.
    if (!answer.created) await db.query('UPDATE source_file SET confirmed_at = now() WHERE sha256 = $1', [sha256]);
    return answer;
  });
};

export const status: Handler = async (request) => {
  requireCoordinator(request);
  return withDb(async (db) => {
    const ready = (await db.query(`SELECT to_regclass('signup_end') IS NOT NULL AS ready`)).rows[0].ready as boolean;
    if (!ready) return { ready, files: [], signups: [] };
    const files = await db.query<Omit<LoadedFile, 'confirmedAt'> & { at: Date }>(
      `SELECT DISTINCT ON (kind, effective_date) kind, effective_date::text AS day, confirmed_at AS at, p.start_date::text AS signup
       FROM source_file LEFT JOIN signup_on(effective_date) p ON true WHERE confirmed_at IS NOT NULL ORDER BY kind, effective_date DESC, confirmed_at DESC`);
    const signups = await db.query<Signup & { entered: boolean }>(
      `SELECT p.start_date::text AS start, p.end_date::text AS "end", EXISTS (SELECT FROM signup_end e WHERE e.start_date = p.start_date AND e.end_date = p.end_date) AS entered
       FROM (SELECT DISTINCT effective_date AS day FROM source_file WHERE kind IN ('runbook', 'seniority') AND confirmed_at IS NOT NULL) s, signup_on(s.day) p
       ORDER BY 1 DESC`);
    return { ready, signups: signups.rows, files: files.rows.map(({ at, ...f }) => ({ ...f, confirmedAt: at.toISOString() })) };
  });
};

/** Sets or clears the last day of a sign-up. Without one it lasts until the next sign-up starts. */
export const setSignupEnd: Handler = async (request) => {
  requireCoordinator(request);
  const { start, end } = await readJson(request, 2000);
  if (!isIsoDate(start) || (end !== null && (!isIsoDate(end) || end < start))) throw new ApiError(400, 'The last day must be a date after the start.');
  return withDb(async (db) => {
    const known = await db.query(`SELECT FROM source_file WHERE kind IN ('runbook', 'seniority') AND confirmed_at IS NOT NULL AND effective_date = $1`, [start]);
    if (!known.rowCount) throw new ApiError(404, 'No sign-up starts on that day.');
    if (end === null) await db.query('DELETE FROM signup_end WHERE start_date = $1', [start]);
    else await db.query('INSERT INTO signup_end (start_date, end_date) VALUES ($1, $2) ON CONFLICT (start_date) DO UPDATE SET end_date = excluded.end_date', [start, end]);
    return { ok: true };
  });
};

/** Creates or updates the tables. Harmless when there is nothing to do. */
export const setup: Handler = async (request) => {
  requireCoordinator(request);
  return withDb(async (db) => ({ applied: await migrate(db) }));
};

export const listNames: Handler = async (request) => {
  requireCoordinator(request);
  return withDb(async (db) => {
    // Names from the newest mark-up and hold-down list that no confirmed spelling covers.
    const waiting = await db.query<NameMatch>(
      `WITH latest AS (
         SELECT DISTINCT ON (kind) id FROM source_file WHERE kind IN ('markup', 'board') AND confirmed_at IS NOT NULL
         ORDER BY kind, effective_date DESC, confirmed_at DESC
       ), printed AS (
         SELECT name_key, printed_name FROM show_up WHERE source_file_id IN (SELECT id FROM latest)
         UNION ALL SELECT name_key, printed_name FROM board_status WHERE source_file_id IN (SELECT id FROM latest)
       )
       SELECT p.name_key AS key, min(p.printed_name) AS printed, min(a.driver_id)::text AS "suggestedId"
       FROM printed p LEFT JOIN driver_alias a ON a.name_key = p.name_key
       WHERE a.confirmed IS NOT TRUE GROUP BY p.name_key ORDER BY 2`);
    const drivers = await db.query<{ id: string; name: string }>('SELECT id, name FROM driver ORDER BY name');
    return { waiting: waiting.rows, drivers: drivers.rows };
  });
};

export const confirmName: Handler = async (request) => {
  requireCoordinator(request);
  const { key, printed, driverId } = await readJson(request, 2000);
  if (typeof key !== 'string' || !key || typeof printed !== 'string' || typeof driverId !== 'string' || !/^\d{1,18}$/.test(driverId)) {
    throw new ApiError(400, 'Choose a driver for this name.');
  }
  return withDb(async (db) => {
    const saved = await db.query(
      `INSERT INTO driver_alias (name_key, printed_name, driver_id, confirmed) SELECT $1, $2, id, true FROM driver WHERE id = $3
       ON CONFLICT (name_key) DO UPDATE SET driver_id = excluded.driver_id, confirmed = true WHERE NOT driver_alias.confirmed`,
      [key.slice(0, 100), printed.slice(0, 100), driverId]);
    if (!saved.rowCount) throw new ApiError(409, 'This name was already matched, or the driver is gone. Reload the page.');
    return { ok: true };
  });
};
