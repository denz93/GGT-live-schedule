// What the pages work out from the schedule. No browser and no network here, so that it can be tested by itself.
import type { Day, RunDetail, Schedule } from '../../src/api/types.ts';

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
