// The site's own calculations. All data is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnalysisRun, Segment } from '../src/api/types.ts';
import { analyse, costRanges, trend } from '../web/src/analysis-data.ts';
import { steps } from '../src/steps.ts';

const segment = (kind: Segment['kind'], block: string | null, leave: number, arrive: number, route: string | null = null): Segment => ({ kind, block, route, trip: null, leave, arrive });

test('a run is reduced to its routes, deadheads, layovers and breaks', () => {
  const shown = steps([
    segment('report', null, 300, 315), segment('trip', '1', 315, 400, '101'), segment('deadhead', '1', 400, 402, '101'),
    segment('trip', '1', 420, 500, '130'), segment('car', '901', 500, 510), segment('car', '902', 573, 580),
    segment('trip', '2', 580, 580, '22'), segment('trip', '2', 590, 640, '22'), segment('ride', null, 652, 660, '132'), segment('turn_in', null, 660, 665),
  ]);
  assert.deepEqual(shown.map((s) => [s.kind, s.route, s.from, s.to]), [
    ['route', '101', 315, 400], ['deadhead', '101', 400, 402], ['layover', null, 402, 420], ['route', '130', 420, 500],
    ['deadhead', 'CAR', 500, 510], ['break', null, 510, 573], ['deadhead', 'CAR', 573, 580],
    ['layover', null, 580, 590], ['route', '22', 590, 640], ['layover', null, 640, 652], ['passenger', '132', 652, 660],
  ]);
});

test('a long wait with the same bus is a layover, also around a deadhead', () => {
  assert.deepEqual(steps([segment('trip', '1', 300, 400, '101'), segment('deadhead', '1', 410, 412), segment('trip', '1', 457, 500, '101')]).map((s) => [s.kind, s.minutes]),
    [['route', 100], ['layover', 10], ['deadhead', 2], ['layover', 45], ['route', 43]]);
  assert.deepEqual(steps([]), []);
});

test('the analysis weighs each run by the days it operates, and leaves runs without pay out of the cost only', () => {
  const run = (dayType: AnalysisRun['dayType'], days: number, cost: string | null, breakMin: number, driveMin: number): AnalysisRun => ({ dayType, days, cost, breakMin, driveMin });
  const book = [run('weekday', 5, '100.10', 60, 300), run('weekday', 4, null, 0, 200), run('saturday', 1, '200.00', 30, 400), run('sunday', 1, '150.00', 0, 100)];
  const ranges = costRanges([book]);
  assert.deepEqual(ranges, [{ from: 10010, to: 12007 }, { from: 12008, to: 14005 }, { from: 14006, to: 16003 }, { from: 16004, to: 18001 }, { from: 18002, to: 20000 }]);
  const week = analyse(book, 'week', ranges);
  assert.deepEqual([week.total, week.runs, week.paidRuns, week.counts], [850.5, 11, 7, [5, 0, 1, 0, 1]]);
  assert.equal(week.average, 850.5 / 7);
  assert.equal(week.breakMin, 330 / 11);
  assert.equal(week.driveMin, 2800 / 11);
  const weekday = analyse(book, 'weekday', ranges);
  assert.deepEqual([weekday.total, weekday.runs, weekday.paidRuns, weekday.counts, weekday.breakMin, weekday.driveMin], [100.1, 2, 1, [1, 0, 0, 0, 0], 30, 250]);
  assert.equal(analyse([], 'week', ranges).average, null);
  assert.deepEqual(costRanges([[run('sunday', 1, '9.99', 0, 0)]]), [{ from: 999, to: 999 }], 'one price is one range');
  assert.deepEqual(costRanges([[run('sunday', 1, null, 0, 0)]]), []);
});

test('the trend is the straight line closest to all shake-ups', () => {
  const up = trend([100, 130, 120, 150])!;
  assert.deepEqual([up.direction, up.first, up.last], ['up', 0, 3]);
  assert.ok(Math.abs(up.from - 104) < 1e-9 && Math.abs(up.to - 146) < 1e-9, `${up.from} ${up.to}`);
  assert.equal(trend([300, null, 200])!.direction, 'down');
  assert.equal(trend([1000, 1001, 1003])!.direction, 'flat');
  assert.deepEqual([trend([]), trend([5]), trend([null, 5])], [null, null, null]);
});
