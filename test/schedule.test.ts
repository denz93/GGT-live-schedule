// The site's own calculations. All data is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Segment } from '../src/api/types.ts';
import { steps } from '../web/src/schedule.ts';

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
