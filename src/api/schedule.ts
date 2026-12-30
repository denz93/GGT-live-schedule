import type { ClientBase } from 'pg';
import { requireSession } from './auth.ts';
import { ApiError, dateParam, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import type { Day, Run, RunDetail, Segment } from './types.ts';

const RUN_COLUMNS = `run_no AS run, start_min AS start, end_min AS "end", start_division AS "startDivision", end_division AS "endDivision",
  on_duty_min AS "onDuty", cost, extra_board AS "extraBoard", is_open AS open`;

export async function readDay(db: ClientBase, date: string): Promise<Day> {
  // In effect that day: a loaded file that starts later does not count.
  const head = await db.query<Pick<Day, 'holiday' | 'service' | 'signup'>>(
    `SELECT s.holiday, s.day_type AS service, f.effective_date::text AS signup FROM service_on($1) s JOIN source_file f ON f.id = s.signup_id`, [date]);
  const markup = await db.query<{ id: string; at: Date }>(`SELECT id, confirmed_at AS at FROM source_file WHERE id = source_for('markup', $1)`, [date]);
  const runs = await db.query<Run>(`SELECT ${RUN_COLUMNS} FROM runs_on($1) ORDER BY start_min, run_no`, [date]);
  const showUps = await db.query<Day['showUps'][number]>(
    `SELECT s.division, s.section, coalesce(d.name, s.printed_name) AS name, s.status, s.code, s.start_min AS start, s.end_min AS "end"
     FROM show_up s LEFT JOIN driver_alias a ON a.name_key = s.name_key AND a.confirmed LEFT JOIN driver d ON d.id = a.driver_id
     WHERE s.source_file_id = $1 ORDER BY s.division, s.position`, [markup.rows[0]?.id ?? null]);
  return {
    date,
    ...(head.rows[0] ?? { holiday: null, service: null, signup: null }),
    markupConfirmedAt: markup.rows[0]?.at.toISOString() ?? null,
    runs: runs.rows,
    showUps: showUps.rows,
  };
}

export async function readRun(db: ClientBase, date: string, run: number): Promise<RunDetail> {
  const row = (await db.query<Run & { run_day_id: string | null }>(`SELECT run_day_id, ${RUN_COLUMNS} FROM runs_on($1) WHERE run_no = $2`, [date, run])).rows[0];
  if (!row) throw new ApiError(404, `Run ${run} does not operate on this day.`);
  const { run_day_id, ...summary } = row;
  if (!run_day_id) return { date, ...summary, book: null };
  const book = (await db.query<{ signup_id: string; start: number; end: number; driving: number; paid: number }>(
    'SELECT signup_id, start_min AS start, end_min AS "end", driving_min AS driving, paid_min AS paid FROM run_day WHERE id = $1', [run_day_id])).rows[0]!;
  const segments = await db.query<Omit<Segment, 'places'> & { places: string[] }>(
    'SELECT kind, block, route, trip, places, leave_min AS leave, arrive_min AS arrive FROM run_segment WHERE run_day_id = $1 ORDER BY seq', [run_day_id]);
  const names = new Map((await db.query<{ code: string; name: string }>('SELECT code, name FROM place WHERE signup_id = $1', [book.signup_id])).rows.map((p) => [p.code, p.name]));
  const { signup_id: _, ...totals } = book;
  return {
    date, ...summary,
    book: {
      ...totals,
      segments: segments.rows.map((s) => ({
        ...s,
        places: s.places.map((printed) => {
          const code = printed.replace(/[()]/g, '');
          return { code, name: names.get(code) ?? null, relief: printed !== code };
        }),
      })),
    },
  };
}

export const day: Handler = async (request, url) => {
  requireSession(request);
  const date = dateParam(url, 'date');
  return withDb((db) => readDay(db, date));
};

export const run: Handler = async (request, url) => {
  requireSession(request);
  const date = dateParam(url, 'date');
  const number = url.searchParams.get('run') ?? '';
  if (!/^\d{1,5}$/.test(number)) throw new ApiError(400, 'run must be a number.');
  return withDb((db) => readRun(db, date, Number(number)));
};
