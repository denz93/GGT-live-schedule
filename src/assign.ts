import type { Day, Run, ShowUpRow } from './api/types.ts';

/** Runs from 11:00 a.m. on are night runs, for the drivers who show up from then on. */
export const NIGHT = 11 * 60;

/** Where drivers come from when a division has none left, the nearest yard first. */
const NEAREST: Record<number, number[]> = { 1: [2, 4, 3], 2: [1, 3, 4], 3: [2, 1, 4], 4: [1, 2, 3] };

export interface Possible { run: Run; driver: ShowUpRow }

/**
 * Who may get which open run, by the order of the mark-up's lists. The runs of a division are handed out by start time:
 * each goes to the first driver on the list who has none yet and has shown up by then. A driver passed over because of
 * a later show-up therefore stays first in line for the next run. Runs that a division cannot cover go to the drivers
 * left in the other divisions. The dispatcher decides, so this is only what the lists suggest.
 */
export function possibleRuns(day: Pick<Day, 'runs' | 'showUps'>): Possible[] {
  const free = new Set(day.showUps.filter((s) => s.status === 'show_up' && s.start !== null));
  const open = day.runs.filter((r) => r.open).toSorted((a, b) => a.start - b.start || a.run - b.run);
  const found: Possible[] = [];
  const cover = (run: Run, division: number | null) => {
    const driver = [...free].find((s) => s.division === division && s.start! <= run.start && s.start! >= NIGHT === run.start >= NIGHT);
    if (!driver) return false;
    free.delete(driver);
    found.push({ run, driver });
    return true;
  };
  const left = open.filter((run) => !cover(run, run.startDivision));
  for (const run of left) (NEAREST[run.startDivision ?? 0] ?? []).some((division) => cover(run, division));
  return found;
}
