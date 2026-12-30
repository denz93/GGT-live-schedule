// What the pages work out from the schedule. No browser and no network here, so that it can be tested by itself.
import type { Day, Run, RunDetail, Schedule, Segment } from '../../src/api/types.ts';

/** A day from the saved schedule, or null when it does not cover that day. */
export function savedDay(schedule: Schedule, date: string): Day | null {
  const day = schedule.days.find((d) => d.date === date);
  if (!day) return null;
  const { runList, ...head } = day;
  return { ...head, runs: schedule.runLists[runList]!.map(({ book: _, ...run }) => run), showUps: [] };
}

export function savedRun(schedule: Schedule, date: string, no: number): RunDetail | null {
  const day = schedule.days.find((d) => d.date === date);
  const found = day && schedule.runLists[day.runList]!.find((r) => r.run === no);
  return found ? { date, ...found, book: found.book === null ? null : schedule.books[found.book]! } : null;
}

/** Puts each run in the first row that is free at its start, when a box covers `width` minutes. Runs come sorted by start. */
export function arrange(runs: Run[], width: number): { run: Run; row: number }[] {
  const freeFrom: number[] = [];
  return runs.map((run) => {
    const free = freeFrom.findIndex((minute) => minute <= run.start);
    const row = free < 0 ? freeFrom.length : free;
    freeFrom[row] = run.start + width;
    return { run, row };
  });
}

export interface Step { kind: 'route' | 'layover' | 'break'; route: string | null; from: number; to: number; /** Without other work in between. */ minutes: number }

/** A shorter time off the bus is a paid wait in the runbook. With this limit the breaks add up to its unpaid time. */
const BREAK_MIN = 30;

/** The routes of a run with the layovers and breaks. Other work, such as bringing the bus to the yard, is left out. */
export function steps(segments: Segment[]): Step[] {
  const out: Step[] = [];
  segments.forEach((s, i) => {
    const before = segments[i - 1];
    const minutes = before ? s.leave - before.arrive : 0;
    if (before && minutes > 0) {
      const sameBus = s.block !== null && s.block === before.block;
      const kind = sameBus || minutes < BREAK_MIN ? 'layover' : 'break';
      const last = out.at(-1);
      if (last?.kind === kind) Object.assign(last, { to: s.leave, minutes: last.minutes + minutes });
      else out.push({ kind, route: null, from: before.arrive, to: s.leave, minutes });
    }
    // A trip without length is where the driver takes over a bus that arrives.
    if (s.kind === 'trip' && s.arrive > s.leave) out.push({ kind: 'route', route: s.route, from: s.leave, to: s.arrive, minutes: s.arrive - s.leave });
  });
  return out;
}
