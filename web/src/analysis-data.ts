// The numbers of the shake-up analysis. No browser and no network here, so that it can be tested by itself.
import type { AnalysisRun } from '../../src/api/types.ts';

/** A normal week counts each run once for every day it operates. The others count each run of that service once. */
export type Period = 'week' | AnalysisRun['dayType'];

/** In whole dollars. A cost exactly at `to` belongs to the next range, except in the last one. */
export interface CostRange { from: number; to: number }

export const RANGES = 5;
/** Every range begins and ends at a multiple of this many dollars. */
const EDGE = 5;
const cents = (cost: string) => Math.round(Number(cost) * 100);

/** Equal steps that cover the lowest to the highest cost of all shake-ups together, so that the counts can be compared. */
export function costRanges(books: AnalysisRun[][]): CostRange[] {
  const costs = books.flat().flatMap((r) => (r.cost === null ? [] : Number(r.cost)));
  if (!costs.length) return [];
  const first = Math.floor(Math.min(...costs) / EDGE) * EDGE;
  const max = Math.max(...costs);
  const step = Math.max(1, Math.ceil((max - first) / RANGES / EDGE)) * EDGE;
  // When all costs are close together, fewer ranges already reach the highest one.
  return Array.from({ length: RANGES }, (_, i) => ({ from: first + i * step, to: first + (i + 1) * step })).filter((r, i) => !i || r.from < max);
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
    const range = ranges.findIndex((x, i) => cost < x.to * 100 || i === ranges.length - 1);
    if (range >= 0) counts[range]! += times;
  }
  const per = (sum: number, n: number) => (n ? sum / n : null);
  return { runs, paidRuns, total: total / 100, average: per(total / 100, paidRuns), breakMin: per(breaks, runs), driveMin: per(driving, runs), counts };
}

/** What the runs of one shake-up cost, in dollars. The average is the one of a normal week, as in the analysis. */
export interface CostScale { min: number; max: number; average: number }

export function costScale(book: AnalysisRun[]): CostScale | null {
  const costs = book.flatMap((r) => (r.cost === null ? [] : Number(r.cost)));
  const { average } = analyse(book, 'week', []);
  return average === null ? null : { min: Math.min(...costs), max: Math.max(...costs), average };
}

/** 1 to 5: in which of five equal steps between the lowest and the highest cost it is. Exactly between two counts as the higher one. */
export function costLevel(cost: string, { min, max }: CostScale): number {
  const [low, high, value] = [min, max, Number(cost)].map((x) => Math.round(x * 100)) as [number, number, number];
  // All runs cost the same.
  if (high <= low) return Math.ceil(RANGES / 2);
  return Math.max(1, Math.min(RANGES, Math.floor(((value - low) * RANGES) / (high - low)) + 1));
}

/** A change below this part of the average is too small to be called a trend. */
const FLAT_PERCENT = 0.5;

export interface Trend {
  /** Position of the first and last known value, and the height of the straight line there. */
  first: number; last: number; from: number; to: number;
  /** Change along the line, compared with its start. */
  percent: number;
  direction: 'up' | 'down' | 'flat';
}

/** The straight line closest to all values (least squares), one step per shake-up. Null with fewer than two values. */
export function trend(values: (number | null)[]): Trend | null {
  const points = values.flatMap((v, i) => (v === null ? [] : [{ i, v }]));
  if (points.length < 2) return null;
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const mi = mean(points.map((p) => p.i));
  const mv = mean(points.map((p) => p.v));
  const slope = points.reduce((sum, p) => sum + (p.i - mi) * (p.v - mv), 0) / points.reduce((sum, p) => sum + (p.i - mi) ** 2, 0);
  const at = (i: number) => mv + slope * (i - mi);
  const first = points[0]!.i;
  const last = points.at(-1)!.i;
  const percent = at(first) ? ((at(last) - at(first)) / at(first)) * 100 : 0;
  return { first, last, from: at(first), to: at(last), percent, direction: Math.abs(percent) < FLAT_PERCENT ? 'flat' : percent > 0 ? 'up' : 'down' };
}
