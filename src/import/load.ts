import type { ClientBase } from 'pg';
import { suggestAliases } from './names.ts';
import type { Board, Extracted, Markup, Runbook, SeniorityList } from './types.ts';
import { nameKey } from './values.ts';

export interface LoadResult {
  sourceFileId: string;
  /** False when this exact file was loaded before; nothing was changed then. */
  created: boolean;
  confirmed: boolean;
  /** Printed names that fit no driver on the seniority list. */
  unmatchedNames: string[];
}

export interface LoadOptions {
  /** Whether drivers see it now. A file that the coordinator has not checked never takes the place of one that is checked. */
  confirm: boolean;
  /** False for a file from a driver. */
  checked?: boolean;
  /** The driver who sent it. */
  uploadedBy?: string;
  /** Fingerprint of the PDF or the version that this was made from, if it is not `sha256` itself. */
  madeFrom?: string;
}

export function effectiveDateOf(data: Extracted): string {
  switch (data.kind) {
    case 'runbook':
    case 'seniority': return data.effectiveDate;
    case 'markup': return data.serviceDate;
    case 'board': return data.listDate;
  }
}

/**
 * Stores one extracted file as a new version, all or nothing. The caller provides a connected client.
 * Scans should be loaded with `confirm: false`, so that a person compares them with the paper first.
 */
export async function loadExtracted(db: ClientBase, data: Extracted, sha256: string, { confirm, checked = true, uploadedBy, madeFrom }: LoadOptions): Promise<LoadResult> {
  const errors = data.issues.filter((i) => i.severity === 'error');
  if (errors.length) {
    throw new Error(`Not loaded, ${errors.length} problem(s) to fix first:\n${errors.map((i) => `  ${i.where}: ${i.message}`).join('\n')}`);
  }
  await db.query('BEGIN');
  try {
    // Two people can send the same day at the same moment. The second one waits here, so that it sees what the first one did.
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${data.kind} ${effectiveDateOf(data)}`]);
    const live = confirm && (checked || !(await db.query('SELECT FROM source_file WHERE kind = $1 AND effective_date = $2 AND confirmed_at IS NOT NULL AND checked', [data.kind, effectiveDateOf(data)])).rowCount);
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO source_file (kind, sha256, effective_date, confirmed_at, checked, uploaded_by, made_from) VALUES ($1, $2, $3, CASE WHEN $4 THEN clock_timestamp() END, $5, $6, $7)
       ON CONFLICT (sha256) DO NOTHING RETURNING id`,
      [data.kind, sha256, effectiveDateOf(data), live, checked, uploadedBy ?? null, madeFrom ?? null],
    );
    const id = inserted.rows[0]?.id;
    if (!id) {
      const old = await db.query<{ id: string; confirmed: boolean }>('SELECT id, confirmed_at IS NOT NULL AS confirmed FROM source_file WHERE sha256 = $1', [sha256]);
      await db.query('ROLLBACK');
      return { sourceFileId: old.rows[0]!.id, created: false, confirmed: old.rows[0]!.confirmed, unmatchedNames: [] };
    }
    await insertRows(db, 'import_issue', data.issues.map((i, seq) => ({ source_file_id: id, seq, location: i.where, message: i.message })));
    if (data.kind === 'runbook') await loadRunbook(db, id, data);
    else if (data.kind === 'seniority') await loadSeniority(db, id, data);
    else if (data.kind === 'markup') await loadMarkup(db, id, data);
    else await loadBoard(db, id, data);
    const unmatchedNames = data.kind === 'runbook' ? [] : await suggestAliases(db);
    await db.query('COMMIT');
    return { sourceFileId: id, created: true, confirmed: live, unmatchedNames };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

/** Inserts rows in batches. Table and column names come from this file only, never from input. */
async function insertRows(db: ClientBase, table: string, rows: Record<string, unknown>[]): Promise<void> {
  const columns = Object.keys(rows[0] ?? {});
  if (!columns.length) return;
  const batch = Math.floor(60000 / columns.length);
  for (let i = 0; i < rows.length; i += batch) {
    const values: unknown[] = [];
    const tuples = rows.slice(i, i + batch).map((row) => `(${columns.map((c) => `$${values.push(row[c])}`).join(', ')})`);
    await db.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')}`, values);
  }
}

async function loadRunbook(db: ClientBase, id: string, book: Runbook): Promise<void> {
  await insertRows(db, 'signup', [{ source_file_id: id, book_code: book.bookCode, effective_date: book.effectiveDate, printed_on: book.printed }]);
  await insertRows(db, 'holiday', book.holidays.map((h) => ({ signup_id: id, day: h.date, name: h.name, service: h.service })));
  await insertRows(db, 'place', book.places.map((p) => ({ signup_id: id, ...p })));
  await insertRows(db, 'run_day', book.runDays.map((r) => ({
    signup_id: id, run_no: r.run, day_type: r.dayType, weekdays: r.weekdays, operated_by_extra_board: r.operatedByExtraBoard,
    start_min: r.start, end_min: r.end, start_place: r.startPlace, end_place: r.endPlace,
    start_division: r.startDivision, end_division: r.endDivision,
    on_duty_min: r.onDuty, spread_min: r.spread, spread_extra_min: r.spreadExtra, driving_min: r.driving, paid_min: r.paid,
    pay_1: r.payRates?.[0], pay_2: r.payRates?.[1], pay_3: r.payRates?.[2], pay_4: r.payRates?.[3],
  })));
  const ids = await db.query<{ id: string; key: string }>(`SELECT id, run_no || '/' || day_type AS key FROM run_day WHERE signup_id = $1`, [id]);
  const byKey = new Map(ids.rows.map((r) => [r.key, r.id]));
  await insertRows(db, 'run_segment', book.runDays.flatMap((r) => r.segments.map((s, seq) => ({
    run_day_id: byKey.get(`${r.run}/${r.dayType}`), seq: seq + 1, kind: s.kind, block: s.block, route: s.route, trip: s.trip,
    places: s.places, leave_min: s.leave, arrive_min: s.arrive,
  }))));
  await insertRows(db, 'roster', book.rosters.map((r) => ({ signup_id: id, roster_no: r.roster, division: r.division, group_relief: r.groupRelief, week: r.week })));
  await insertRows(db, 'roster_holiday', book.rosters.flatMap((r) => r.holidays.map((h) => ({ signup_id: id, roster_no: r.roster, day: h.date, run_no: h.run }))));
}

async function loadSeniority(db: ClientBase, id: string, list: SeniorityList): Promise<void> {
  const keys = new Set<string>();
  const rows = [];
  for (const e of list.entries) {
    const key = nameKey(e.name);
    // Two drivers with one name need a person to tell them apart.
    if (keys.has(key)) throw new Error(`Two drivers on the list are named ${e.name}.`);
    keys.add(key);
    // A suggestion made earlier from another file does not count; the list's own spelling is certain.
    const known = await db.query<{ driver_id: string }>('SELECT driver_id FROM driver_alias WHERE name_key = $1 AND confirmed', [key]);
    let driver = known.rows[0]?.driver_id;
    if (!driver) {
      driver = (await db.query<{ id: string }>('INSERT INTO driver (name) VALUES ($1) RETURNING id', [e.name])).rows[0]!.id;
      await db.query(
        `INSERT INTO driver_alias (name_key, printed_name, driver_id, confirmed) VALUES ($1, $2, $3, true)
         ON CONFLICT (name_key) DO UPDATE SET printed_name = excluded.printed_name, driver_id = excluded.driver_id, confirmed = true`,
        [key, e.name, driver],
      );
    }
    rows.push({
      source_file_id: id, seniority_no: e.seniority, driver_id: driver, seniority_date: e.seniorityDate,
      bid_no: e.bid, days_off: e.daysOff, division: e.division, bid_group: e.group,
    });
  }
  await insertRows(db, 'driver_bid', rows);
}

async function loadMarkup(db: ClientBase, id: string, markup: Markup): Promise<void> {
  await insertRows(db, 'show_up', markup.showUps.map((s) => ({
    source_file_id: id, division: s.division, position: s.position, section: s.section, printed_name: s.name, name_key: nameKey(s.name),
    status: s.status, code: s.code, start_min: s.start, end_min: s.end,
  })));
  await insertRows(db, 'open_run', markup.openRuns.map((o) => ({
    source_file_id: id, run_no: o.run, from_division: o.fromDivision, to_division: o.toDivision, start_min: o.start, end_min: o.end,
  })));
  // Compare each open run with the book in effect that day.
  await db.query(
    `INSERT INTO import_issue (source_file_id, seq, location, message)
     SELECT $1, $3 + row_number() OVER (ORDER BY o.run_no), 'run ' || o.run_no,
       CASE WHEN s.signup_id IS NULL THEN 'No confirmed runbook covers this day'
         WHEN r.id IS NULL THEN 'Open run is not in the runbook for this day'
         ELSE 'Times or divisions differ from the runbook' END
     FROM open_run o LEFT JOIN service_on($2) s ON true
     LEFT JOIN run_day r ON r.signup_id = s.signup_id AND r.day_type = s.day_type AND r.run_no = o.run_no
     WHERE o.source_file_id = $1 AND (r.start_min, r.end_min, r.start_division, r.end_division)
       IS DISTINCT FROM (o.start_min, o.end_min, o.from_division, o.to_division)`,
    [id, markup.serviceDate, markup.issues.length],
  );
}

async function loadBoard(db: ClientBase, id: string, board: Board): Promise<void> {
  await insertRows(db, 'board_status', board.entries.map((e) => ({
    source_file_id: id, division: e.division, night_board: e.nightBoard, position: e.position, printed_name: e.name, name_key: nameKey(e.name),
    days_off: e.daysOff, state: e.status, hold_down_run: e.holdDownRun, other_division: e.otherDivision,
    until_date: e.until, until_further_notice: e.untilFurtherNotice,
  })));
  await db.query(
    `INSERT INTO import_issue (source_file_id, seq, location, message)
     SELECT $1, $3 + row_number() OVER (ORDER BY b.hold_down_run), 'run ' || b.hold_down_run, 'Hold-down on a run that is not in the runbook'
     FROM board_status b
     WHERE b.source_file_id = $1 AND b.hold_down_run IS NOT NULL AND NOT EXISTS (
       SELECT FROM run_day r WHERE r.signup_id = source_for('runbook', $2) AND r.run_no = b.hold_down_run)`,
    [id, board.listDate, board.issues.length],
  );
}
