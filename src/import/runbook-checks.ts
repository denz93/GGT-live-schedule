import type { Runbook, RunDay } from './types.ts';

// Apart from the reader, because the API repeats these checks and should not carry the PDF library with it.

export const DAY_NAMES = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

const fmt = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;

/** Checks that a book agrees with itself, and adds what is wrong to its issues. `driverOff` is the text of the days off, by roster. */
export function checkRunbook(book: Runbook, driverOff: Map<number, string>) {
  const { issues } = book;
  const error = (where: string, message: string) => issues.push({ severity: 'error', where, message });
  if (!book.runDays.length) error('book', 'No runs were read');
  if (!book.rosters.length) error('book', 'No rosters were read');

  const byKey = new Map<string, RunDay>();
  const offTotals: string[] = [];
  for (const day of book.runDays) {
    const where = `run ${day.run} ${day.dayType}`;
    const key = `${day.run}/${day.dayType}`;
    if (byKey.has(key)) error(where, 'Listed twice');
    byKey.set(key, day);

    if (day.end - day.start !== day.spread) error(where, `Spread is ${fmt(day.spread)} but the times span ${fmt(day.end - day.start)}`);
    const driving = day.segments
      .filter((s) => !['report', 'sign_on', 'turn_in'].includes(s.kind))
      .reduce((sum, s) => sum + s.arrive - s.leave, 0);
    if (driving !== day.driving) offTotals.push(where);
    day.segments.forEach((s, i) => {
      if (s.arrive < s.leave || (i > 0 && s.leave < day.segments[i - 1]!.arrive)) error(where, `Line ${i + 1} is out of time order`);
    });
    if (day.startDivision === null) issues.push({ severity: 'review', where, message: `Starts at ${day.startPlace}, which is not a division` });
  }

  // Both known books print a driving total up to 29 minutes below the sum of the lines for many weekend runs,
  // although each line agrees with its own times. The lines are right, so this is not treated as a misread.
  if (offTotals.length) {
    issues.push({ severity: 'review', where: 'book', message: `Printed driving total differs from the sum of the lines for ${offTotals.length} runs: ${offTotals.join(', ')}` });
  }

  // Every run a roster works must be in the book for that day, and every run must be on a roster.
  const used = new Set<string>();
  for (const roster of book.rosters) {
    roster.week.forEach((run, weekday) => {
      if (run === null) return;
      const type = weekday === 0 ? 'sunday' : weekday === 6 ? 'saturday' : 'weekday';
      const day = byKey.get(`${run}/${type}`);
      if (!day?.weekdays.includes(weekday)) error(`roster ${roster.roster}`, `Works run ${run} on weekday ${weekday}, which the book does not list`);
      used.add(`${run}/${type}`);
    });
    const expected = [...roster.week.keys()].filter((d) => roster.week[d] === null);
    const text = driverOff.get(roster.roster);
    if (!roster.groupRelief && text !== undefined) {
      const printed = DAY_NAMES.flatMap((n, i) => (text.includes(n) ? [i] : []));
      if (printed.join() !== expected.join()) error(`roster ${roster.roster}`, `Days off differ: "${text}" against the duty break down`);
    }
  }
  const readRosters = new Set(book.rosters.map((r) => r.roster));
  for (const [key, day] of byKey) {
    if (used.has(key) || day.operatedByExtraBoard) continue;
    // Two books print weekend runs that no roster works, although the roster of that number was read and is off then.
    // Without that roster, a line of the duty break down was probably missed.
    if (readRosters.has(day.run)) issues.push({ severity: 'review', where: `run ${key}`, message: 'The book lists this run, but no roster works it' });
    else error(`run ${key}`, 'On no roster in the duty break down');
  }
}
