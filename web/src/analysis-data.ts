// The numbers of the shake-up analysis. No browser and no network here, so that it can be tested by itself.
import type { AnalysisRun } from '../../src/api/types.ts';

/** A normal week counts each run once for every day it operates. The others count each run of that service once. */
export type Period = 'week' | AnalysisRun['dayType'];

/** In cents, both ends included. */
export interface CostRange { from: number; to: number }

const RANGES = 5;
const cents = (cost: string) => Math.round(Number(cost) * 100);

/** Equal steps from the lowest to the highest cost of all shake-ups together, so that the counts can be compared. */
export function costRanges(books: AnalysisRun[][]): CostRange[] {
  const costs = books.flat().flatMap((r) => (r.cost === null ? [] : cents(r.cost)));
  if (!costs.length) return [];
  const min = Math.min(...costs);
  const max = Math.max(...costs);
  const starts = [...new Set(Array.from({ length: RANGES }, (_, i) => min + Math.ceil(((max - min) * i) / RANGES)))];
  return starts.map((from, i) => ({ from, to: (starts[i + 1] ?? max + 1) - 1 }));
}

export interface Figures {
  runs: number;
  /** Runs with a cost in the runbook. Only these count in `total`, `average` and `counts`. */
  paidRuns: number;
  total: number;
  average: number | null;
  /** Averages per run, in minutes. A run without a break counts as 0. */
  breakMin: number | null;
  driveMin: number | null;
  /** Runs in each cost range. */
  counts: number[];
}

export function analyse(book: AnalysisRun[], period: Period, ranges: CostRange[]): Figures {
  const counts = ranges.map(() => 0);
  let runs = 0, paidRuns = 0, total = 0, breaks = 0, driving = 0;
  for (const r of book) {
    if (period !== 'week' && r.dayType !== period) continue;
    const times = period === 'week' ? r.days : 1;
    runs += times;
    breaks += r.breakMin * times;
    driving += r.driveMin * times;
    if (r.cost === null) continue;
    const cost = cents(r.cost);
    paidRuns += times;
    total += cost * times;
    const range = ranges.findIndex((x) => cost >= x.from && cost <= x.to);
    if (range >= 0) counts[range]! += times;
  }
  const per = (sum: number, n: number) => (n ? sum / n : null);
  return { runs, paidRuns, total: total / 100, average: per(total / 100, paidRuns), breakMin: per(breaks, runs), driveMin: per(driving, runs), counts };
}
