import { migrate } from '../import/db.ts';
import type { Board, BoardEntry, Issue, Markup, OpenRun, ShowUp } from '../import/types.ts';
import { requireCoordinator, requireSession } from './auth.ts';
import { ApiError, isIsoDate, readJson, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import type { LoadedFile, NameMatch, Status } from './types.ts';

/**
 * What is loaded. Every driver can see it, to know whether a file is still needed. Only the coordinator sees who sent
 * a file, and which other versions drivers have sent.
 */
export const status: Handler = async (request): Promise<Status> => {
  const forCoordinator = requireSession(request).role === 'coordinator';
  return withDb(async (db) => {
    const ready = (await db.query(`SELECT EXISTS (SELECT FROM pg_attribute WHERE attrelid = to_regclass('source_file') AND attname = 'made_from') AS ready`)).rows[0].ready as boolean;
    if (!ready) return { ready, files: [], waiting: [], signups: [] };
    const list = async (which: string) => (await db.query<Omit<LoadedFile, 'at'> & { at: Date }>(
      `SELECT f.id, f.kind, f.effective_date::text AS day, coalesce(f.confirmed_at, f.imported_at) AS at, f.checked, d.name AS by, p.start_date::text AS signup,
         (SELECT count(*)::int FROM import_issue i WHERE i.source_file_id = f.id) AS points
       FROM (${which}) f LEFT JOIN signup_on(f.effective_date) p ON true LEFT JOIN driver d ON d.id = f.uploaded_by`,
    )).rows.map(({ at, by, ...f }): LoadedFile => ({ ...f, at: at.toISOString(), ...(forCoordinator ? { by } : {}) }));
    const files = await list(`SELECT DISTINCT ON (kind, effective_date) * FROM source_file WHERE confirmed_at IS NOT NULL ORDER BY kind, effective_date DESC, confirmed_at DESC, id DESC`);
    const waiting = forCoordinator ? await list(`SELECT * FROM source_file WHERE confirmed_at IS NULL AND NOT checked ORDER BY imported_at DESC LIMIT 30`) : [];
    const signups = await db.query<Status['signups'][number]>(
      `SELECT p.start_date::text AS start, p.end_date::text AS "end", EXISTS (SELECT FROM signup_end e WHERE e.start_date = p.start_date AND e.end_date = p.end_date) AS entered
       FROM (SELECT DISTINCT effective_date AS day FROM source_file WHERE kind IN ('runbook', 'seniority') AND confirmed_at IS NOT NULL) s, signup_on(s.day) p
       ORDER BY 1 DESC`);
    return { ready, files, waiting, signups: signups.rows };
  });
};

const fileId = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{1,18}$/.test(value)) throw new ApiError(400, 'Choose a file.');
  return value;
};

/** A stored scan as it was read, for the coordinator to correct. The corrected one is sent to `upload` like a new scan. */
export const openFile: Handler = async (request, url): Promise<{ sha256: string; data: Markup | Board }> => {
  requireCoordinator(request);
  const id = fileId(url.searchParams.get('id'));
  return withDb(async (db) => {
    const file = (await db.query<{ sha256: string; kind: string; day: string }>('SELECT sha256, kind, effective_date::text AS day FROM source_file WHERE id = $1', [id])).rows[0];
    if (file?.kind !== 'markup' && file?.kind !== 'board') throw new ApiError(404, 'There is no such mark-up or hold-down list.');
    const issues = (await db.query<Issue>(`SELECT 'review' AS severity, location AS "where", message FROM import_issue WHERE source_file_id = $1 ORDER BY seq`, [id])).rows;
    if (file.kind === 'markup') {
      const showUps = await db.query<ShowUp>(
        `SELECT division, position, section, printed_name AS name, status, code, start_min AS start, end_min AS "end" FROM show_up WHERE source_file_id = $1 ORDER BY division, position`, [id]);
      const openRuns = await db.query<OpenRun>(
        `SELECT run_no AS run, from_division AS "fromDivision", to_division AS "toDivision", start_min AS start, end_min AS "end" FROM open_run WHERE source_file_id = $1 ORDER BY from_division, start_min, run_no`, [id]);
      return { sha256: file.sha256, data: { kind: 'markup', serviceDate: file.day, showUps: showUps.rows, openRuns: openRuns.rows, issues } };
    }
    const entries = await db.query<BoardEntry>(
      `SELECT division, night_board AS "nightBoard", position, printed_name AS name, days_off AS "daysOff", state AS status, hold_down_run AS "holdDownRun",
         other_division AS "otherDivision", until_date::text AS until, until_further_notice AS "untilFurtherNotice"
       FROM board_status WHERE source_file_id = $1 ORDER BY division, night_board, position`, [id]);
    return { sha256: file.sha256, data: { kind: 'board', listDate: file.day, entries: entries.rows, issues } };
  });
};

/**
 * Approves a version that a driver sent, or takes a version away from drivers. The one before it then counts again.
 * Nothing is deleted, and sending a removed file again does not bring it back, unless the coordinator does it.
 */
export const decideFile: Handler = async (request) => {
  requireCoordinator(request);
  const { id, action } = await readJson(request, 2000);
  if (action !== 'approve' && action !== 'remove') throw new ApiError(400, 'Approve or remove?');
  return withDb(async (db) => {
    const changed = await db.query('UPDATE source_file SET checked = true, confirmed_at = CASE WHEN $2 THEN clock_timestamp() END WHERE id = $1', [fileId(id), action === 'approve']);
    if (!changed.rowCount) throw new ApiError(404, 'This file is gone. Reload the page.');
    return { ok: true };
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
