// The site's own calculations. All data is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Run, Segment } from '../src/api/types.ts';
import { arrange, steps } from '../web/src/schedule.ts';

const segment = (kind: Segment['kind'], block: string | null, leave: number, arrive: number, route: string | null = null): Segment => ({ kind, block, route, trip: null, leave, arrive });

test('a run is reduced to its routes, layovers and breaks', () => {
  const shown = steps([
    segment('report', null, 300, 315), segment('trip', '1', 315, 400, '101'), segment('deadhead', '1', 400, 402, '101'),
    segment('trip', '1', 420, 500, '130'), segment('car', '901', 500, 510), segment('car', '902', 573, 580),
    segment('trip', '2', 580, 580, '22'), segment('trip', '2', 590, 640, '22'), segment('ride', null, 652, 660), segment('turn_in', null, 660, 665),
  ]);
  assert.deepEqual(shown.map((s) => [s.kind, s.route, s.from, s.to]), [
    ['route', '101', 315, 400], ['layover', null, 402, 420], ['route', '130', 420, 500], ['break', null, 510, 573],
    ['layover', null, 580, 590], ['route', '22', 590, 640], ['layover', null, 640, 652],
  ]);
});

test('a long wait with the same bus is a layover, and waits around other work are one', () => {
  assert.deepEqual(steps([segment('trip', '1', 300, 400, '101'), segment('deadhead', '1', 410, 412), segment('trip', '1', 457, 500, '101')])[1],
    { kind: 'layover', route: null, from: 400, to: 457, minutes: 55 });
  assert.deepEqual(steps([]), []);
});

test('boxes in one row never overlap', () => {
  const runs = [300, 300, 305, 335, 336, 340, 400].map((start, i) => ({ run: i, start }) as Run);
  assert.deepEqual(arrange(runs, 35).map((p) => p.row), [0, 1, 2, 0, 1, 2, 0]);
});
