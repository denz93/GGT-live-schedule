import type { ClientBase } from 'pg';
import { parseDaysOff, weekdayOf } from '../import/values.ts';
import { requireSession } from './auth.ts';
import { ApiError, dateParam, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import type { Plan, PlanDay } from './types.ts';

/** Everything known about one driver on one day, before deciding which paper counts. */
export interface DayFacts {
  date: string;
  holiday: string | null;
  service: 'weekday' | 'saturday' | 'sunday' | null;
  /** The driver's row on the mark-up of the day. */
  markup: { status: 'show_up' | 'off' | 'unavailable' | 'blank'; code: string | null; start: number | null; end: number | null } | null;
  /** The driver's row on the hold-down list in effect. */
  board: { state: 'available' | 'hold_down' | 'nights' | 'unavailable'; daysOff: string | null; run: number | null; until: string | null } | null;
  bid: { group: 'regular' | 'group_relief' | 'extra_board'; no: number; daysOff: string | null } | null;
  /** Work of the roster the driver bid or holds down, from the runbook: `run` null is a day off. */
  roster: { run: number | null } | null;
  /** Times of a run on this day. Null if it does not operate. */
  times: (run: number) => { start: number; end: number } | null;
}

/** The newest and most specific paper wins: mark-up of the day, then hold-down list, then the bid. */
export function planDay(facts: DayFacts): PlanDay {
  const { date, holiday, markup, board, bid, roster } = facts;
  const day = (kind: PlanDay['kind'], source: PlanDay['source'], more: Partial<PlanDay> = {}): PlanDay =>
    ({ date, holiday, kind, source, run: null, start: null, end: null, code: null, ...more });
  // `otherwise` is what is left to say when the book has no such run on this day.
  const work = (run: number, source: PlanDay['source'], otherwise: PlanDay['kind']) => {
    const times = facts.times(run);
    return times ? day('run', source, { run, ...times }) : day(otherwise, source);
  };
  /** Whether a days off code covers this day. Null when the paper does not say, as for most holidays. */
  const isOff = (code: string | null): boolean | null => {
    const off = code ? parseDaysOff(code) : null;
    if (!off) return null;
    const weekday = off.weekdays.includes(weekdayOf(date));
    if (!holiday) return weekday;
    if (off.holidays && facts.service === 'sunday') return true;
    return weekday || off.holidays ? null : false;
  };

  if (markup?.status === 'show_up') return day('show_up', 'markup', { start: markup.start, end: markup.end, code: markup.code });
  if (markup?.status === 'off' || markup?.status === 'unavailable') return day(markup.status, 'markup');

  if (board) {
    const ended = board.until !== null && board.until < date;
    if (board.state === 'unavailable' && !ended) return day('unavailable', 'board');
    // Once a hold-down ends its days off end with it, and the next ones are not known yet.
    if (board.state === 'hold_down' && ended) return day('board', 'board');
    if (board.state === 'hold_down' && holiday) {
      // On a holiday the book says who works.
      if (!roster) return day('unknown', 'board');
      return roster.run === null ? day('off', 'board') : work(roster.run, 'board', 'unknown');
    }
    const off = isOff(board.daysOff);
    if (off) return day('off', 'board');
    if (board.state === 'hold_down' && board.run !== null) return work(board.run, 'board', 'board');
    return day(off === null && holiday ? 'unknown' : 'board', 'board');
  }

  if (bid?.group === 'extra_board') return day(isOff(bid.daysOff) ? 'off' : 'board', 'bid');
  if (bid && roster) return roster.run === null ? day('off', 'bid') : work(roster.run, 'bid', 'unknown');
  // A run that a driver bid although the book keeps it for the extra board has no roster line. The bid wins.
  if (bid?.group === 'regular' && !holiday) return isOff(bid.daysOff) ? day('off', 'bid') : work(bid.no, 'bid', 'unknown');
  return day('unknown', null);
}

interface Row {
  date: string;
  holiday: string | null;
  day_type: DayFacts['service'];
  signup_id: string | null;
  m_status: 'show_up' | 'off' | 'unavailable' | 'blank' | null;
  m_code: string | null;
  m_start: number | null;
  m_end: number | null;
  b_state: 'available' | 'hold_down' | 'nights' | 'unavailable' | null;
  b_days_off: string | null;
  b_run: number | null;
  b_until: string | null;
  bid_group: 'regular' | 'group_relief' | 'extra_board' | null;
  bid_days_off: string | null;
  has_roster: boolean;
  roster_run: number | null;
  bid_no: number | null;
}

export async function readPlan(db: ClientBase, driverId: string, from: string, to: string): Promise<Plan> {
  const driver = (await db.query<{ name: string; waiting: boolean }>(
    `SELECT name, EXISTS (SELECT FROM driver_alias a WHERE a.driver_id = d.id AND NOT a.confirmed) AS waiting FROM driver d WHERE id = $1`, [driverId])).rows[0];
  if (!driver) throw new ApiError(401, 'Please log in again.');

  const { rows } = await db.query<Row>(`
    WITH mine AS (SELECT name_key FROM driver_alias WHERE driver_id = $1 AND confirmed),
    day AS (
      SELECT d::date AS day, source_for('markup', d::date) AS markup_id, source_for('board', d::date) AS board_id, source_for('seniority', d::date) AS bid_id
      FROM generate_series($2::date, $3::date, interval '1 day') d
    )
    SELECT day.day::text AS date, s.holiday, s.day_type, s.signup_id,
      m.status AS m_status, m.code AS m_code, m.start_min AS m_start, m.end_min AS m_end,
      b.state AS b_state, b.days_off AS b_days_off, b.hold_down_run AS b_run, b.until_date::text AS b_until,
      bid.bid_group, bid.days_off AS bid_days_off, bid.bid_no,
      r.roster_no IS NOT NULL AS has_roster,
      CASE WHEN h.roster_no IS NOT NULL THEN h.run_no ELSE r.week[extract(dow FROM day.day)::int + 1] END AS roster_run
    FROM day
    LEFT JOIN service_on(day.day) s ON true
    LEFT JOIN LATERAL (
      SELECT * FROM show_up x WHERE x.source_file_id = day.markup_id AND x.name_key IN (SELECT name_key FROM mine) ORDER BY x.position LIMIT 1
    ) m ON true
    LEFT JOIN driver_bid bid ON bid.source_file_id = day.bid_id AND bid.driver_id = $1
    -- A new sign-up ends the hold-downs of the one before, so an older list says nothing about it.
    LEFT JOIN LATERAL (
      SELECT x.* FROM board_status x JOIN source_file f ON f.id = x.source_file_id
      WHERE x.source_file_id = day.board_id AND x.name_key IN (SELECT name_key FROM mine) AND x.state <> 'other_division'
        AND f.effective_date >= (SELECT effective_date FROM source_file WHERE id = s.signup_id)
      ORDER BY x.night_board, x.division LIMIT 1
    ) b ON true
    LEFT JOIN roster r ON r.signup_id = s.signup_id
      AND r.roster_no = CASE WHEN b.state IS NOT NULL THEN b.hold_down_run WHEN bid.bid_group <> 'extra_board' THEN bid.bid_no END
    LEFT JOIN roster_holiday h ON h.signup_id = r.signup_id AND h.roster_no = r.roster_no AND h.day = day.day
    ORDER BY day.day`, [driverId, from, to]);

  // Times of every run that may be needed, looked up once.
  const wanted = [...new Set(rows.flatMap((r) => [r.b_run, r.roster_run, r.bid_no]).filter((n) => n !== null))];
  const signups = [...new Set(rows.map((r) => r.signup_id).filter((n) => n !== null))];
  const runs = await db.query<{ key: string; weekdays: number[]; start: number; end: number }>(
    `SELECT signup_id || '/' || day_type || '/' || run_no AS key, weekdays, start_min AS start, end_min AS "end"
     FROM run_day WHERE signup_id = ANY ($1::bigint[]) AND run_no = ANY ($2::int[])`, [signups, wanted]);
  const byKey = new Map(runs.rows.map((r) => [r.key, r]));

  const days = rows.map((r) => planDay({
    date: r.date,
    holiday: r.holiday,
    service: r.day_type,
    markup: r.m_status && { status: r.m_status, code: r.m_code, start: r.m_start, end: r.m_end },
    board: r.b_state && { state: r.b_state, daysOff: r.b_days_off, run: r.b_run, until: r.b_until },
    bid: r.bid_group && { group: r.bid_group, no: r.bid_no!, daysOff: r.bid_days_off },
    roster: r.has_roster ? { run: r.roster_run } : null,
    times: (run) => {
      const found = byKey.get(`${r.signup_id}/${r.day_type}/${run}`);
      if (!found || (r.day_type === 'weekday' && !found.weekdays.includes(weekdayOf(r.date)))) return null;
      return { start: found.start, end: found.end };
    },
  }));
  return { name: driver.name, nameConfirmed: !driver.waiting, days };
}

export const plan: Handler = async (request, url) => {
  const session = requireSession(request);
  if (session.role !== 'driver') throw new ApiError(403, 'Log in as a driver to see a personal calendar.');
  const from = dateParam(url, 'from');
  const to = dateParam(url, 'to');
  const length = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (length < 0 || length > 62) throw new ApiError(400, 'Ask for at most two months.');
  return withDb((db) => readPlan(db, session.driverId, from, to));
};
