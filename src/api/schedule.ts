import type { ClientBase } from 'pg';
import { requireSession } from './auth.ts';
import { ApiError, dateParam, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import { pacificToday } from './today.ts';
import type { Book, Day, Run, RunDetail, Schedule, Segment, Signup } from './types.ts';

const RUN_COLUMNS = `run_no AS run, start_min AS start, end_min AS "end", start_division AS "startDivision", end_division AS "endDivision",
  on_duty_min AS "onDuty", cost, is_open AS open`;

/** For `markupUnchecked`. Read through JSON, so that the site still works between an update and "Set up", when the column is missing. */
const UNCHECKED = `CASE WHEN (to_jsonb(f)->>'checked')::boolean IS FALSE THEN (SELECT count(*)::int FROM import_issue i WHERE i.source_file_id = f.id) END`;

export async function readDay(db: ClientBase, date: string): Promise<Day> {
  const signup = await db.query<Signup>('SELECT start_date::text AS start, end_date::text AS "end" FROM signup_on($1)', [date]);
  const head = await db.query<Pick<Day, 'holiday' | 'service'>>('SELECT holiday, day_type AS service FROM service_on($1)', [date]);
  const markup = await db.query<{ id: string; at: Date; unchecked: number | null }>(`SELECT id, confirmed_at AS at, ${UNCHECKED} AS unchecked FROM source_file f WHERE id = source_for('markup', $1)`, [date]);
  const runs = await db.query<Run>(`SELECT ${RUN_COLUMNS} FROM runs_on($1) ORDER BY start_min, run_no`, [date]);
  const showUps = await db.query<Day['showUps'][number]>(
    `SELECT s.division, s.section, coalesce(d.name, s.printed_name) AS name, s.status, s.code, s.start_min AS start, s.end_min AS "end"
     FROM show_up s LEFT JOIN driver_alias a ON a.name_key = s.name_key AND a.confirmed LEFT JOIN driver d ON d.id = a.driver_id
     WHERE s.source_file_id = $1 ORDER BY s.division, s.position`, [markup.rows[0]?.id ?? null]);
  return {
    date,
    ...(head.rows[0] ?? { holiday: null, service: null }),
    signup: signup.rows[0] ?? null,
    markupConfirmedAt: markup.rows[0]?.at.toISOString() ?? null,
    markupUnchecked: markup.rows[0]?.unchecked ?? null,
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

/** Longer than most sign-ups. The site asks again while it is used, so the end of a longer one follows later. */
const SCHEDULE_DAYS = 130;

/** Every day from `from` on that a sign-up covers, with the detail of every run. */
export async function readSchedule(db: ClientBase, from: string): Promise<Schedule> {
  const days = await db.query<{ date: string; start: string; end: string | null; holiday: string | null; service: Day['service']; markup: string | null; at: Date | null; unchecked: number | null }>(
    `SELECT d::date::text AS date, s.start_date::text AS start, s.end_date::text AS "end", v.holiday, v.day_type AS service, f.id AS markup, f.confirmed_at AS at, ${UNCHECKED} AS unchecked
     FROM generate_series($1::date, $1::date + $2::int, interval '1 day') d CROSS JOIN LATERAL signup_on(d::date) s
     LEFT JOIN LATERAL service_on(d::date) v ON true LEFT JOIN source_file f ON f.id = source_for('markup', d::date)
     ORDER BY d`, [from, SCHEDULE_DAYS]);
  const schedule: Schedule = { days: [], runLists: [], books: {} };
  // These four decide which runs a day has, see runs_on.
  const known = new Map<string, number>();
  for (const { start, end, markup, at, unchecked, ...head } of days.rows) {
    const key = [start, head.service, new Date(`${head.date}T00:00:00Z`).getUTCDay(), markup].join();
    let runList = known.get(key);
    if (runList === undefined) {
      const runs = await db.query<Schedule['runLists'][number][number]>(`SELECT run_day_id AS book, ${RUN_COLUMNS} FROM runs_on($1) ORDER BY start_min, run_no`, [head.date]);
      runList = schedule.runLists.push(runs.rows) - 1;
      known.set(key, runList);
    }
    schedule.days.push({ ...head, signup: { start, end }, markupConfirmedAt: at?.toISOString() ?? null, markupUnchecked: unchecked, runList });
  }
  const ids = [...new Set(schedule.runLists.flat().flatMap((r) => r.book ?? []))];
  const books = await db.query<Omit<Book, 'segments'> & { id: string }>(
    'SELECT id, start_min AS start, end_min AS "end", driving_min AS driving, paid_min AS paid FROM run_day WHERE id = ANY ($1)', [ids]);
  for (const { id, ...book } of books.rows) schedule.books[id] = { ...book, segments: [] };
  const segments = await db.query<Segment & { id: string }>(
    'SELECT run_day_id AS id, kind, block, route, trip, leave_min AS leave, arrive_min AS arrive FROM run_segment WHERE run_day_id = ANY ($1) ORDER BY run_day_id, seq', [ids]);
  for (const { id, ...segment } of segments.rows) schedule.books[id]!.segments.push(segment);
  return schedule;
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

export const schedule: Handler = async (request) => {
  requireSession(request);
  return withDb((db) => readSchedule(db, pacificToday(new Date(Date.now() - 86_400_000))));
};
