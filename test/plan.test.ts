import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameFits } from '../src/api/login.ts';
import { planDay, type DayFacts } from '../src/api/plan.ts';

// 2027-02-01 is a Monday.
const facts = (more: Partial<DayFacts>): DayFacts => ({
  date: '2027-02-01', holiday: null, service: 'weekday', markup: null, board: null, bid: null, roster: null,
  times: (run) => (run === 7 ? { start: 300, end: 800 } : null), ...more,
});
const holdDown = { state: 'hold_down', daysOff: 'TW', run: 7, until: '2027-02-03' } as const;
const kind = (more: Partial<DayFacts>) => planDay(facts(more)).kind;

test('the mark-up wins over the hold-down list, which wins over the bid', () => {
  const markup = { status: 'show_up', code: 'D1WP1', start: 315, end: 1055 } as const;
  const all = { markup, board: holdDown, bid: { group: 'extra_board', no: 1001, daysOff: null } } as const;
  assert.deepEqual(planDay(facts(all)), { date: '2027-02-01', holiday: null, kind: 'show_up', source: 'markup', run: null, start: 315, end: 1055, code: 'D1WP1' });
  const held = planDay(facts({ ...all, markup: { status: 'blank', code: null, start: null, end: null } }));
  assert.deepEqual([held.kind, held.source, held.run, held.start], ['run', 'board', 7, 300], 'an empty mark-up line says nothing');
  assert.equal(planDay(facts({ bid: all.bid })).source, 'bid');
});

test('hold-downs', () => {
  assert.equal(kind({ board: holdDown, date: '2027-02-02' }), 'off');
  assert.equal(kind({ board: holdDown, date: '2027-02-04' }), 'board', 'days off end with the hold-down');
  assert.equal(kind({ board: { ...holdDown, run: 8 } }), 'board', 'the run does not operate that day');
  assert.equal(kind({ board: holdDown, holiday: 'Founders Day', service: 'sunday' }), 'unknown');
  assert.equal(kind({ board: holdDown, holiday: 'Founders Day', service: 'sunday', roster: { run: null } }), 'off');
});

test('absences end on their last day', () => {
  const away = { state: 'unavailable', daysOff: null, run: null, until: '2027-02-01' } as const;
  assert.equal(kind({ board: away }), 'unavailable');
  assert.equal(kind({ board: away, date: '2027-02-02' }), 'board');
});

test('days off on holidays are only claimed when the paper says so', () => {
  const available = (daysOff: string) => ({ state: 'available', daysOff, run: null, until: null }) as const;
  const holiday = { holiday: 'Founders Day', service: 'sunday' } as const;
  assert.equal(kind({ board: available('SM') }), 'off');
  assert.equal(kind({ board: available('SSH') }), 'board');
  assert.equal(kind({ board: available('SSH'), ...holiday }), 'off');
  assert.equal(kind({ board: available('SM'), ...holiday }), 'unknown');
  assert.equal(kind({ board: available('TW'), ...holiday }), 'board');
});

test('regular bids', () => {
  const bid = { group: 'regular', no: 7, daysOff: 'SM' } as const;
  assert.equal(kind({ bid, roster: { run: 7 } }), 'run');
  assert.equal(kind({ bid, roster: { run: null } }), 'off');
  assert.equal(kind({ bid }), 'off', 'a run without a roster line follows the days off of the bid');
  assert.equal(kind({ bid, date: '2027-02-02' }), 'run');
  assert.equal(kind({}), 'unknown');
});

test('a typed name fits in any order and without middle names, but one word is not enough', () => {
  const name = "O'Sample-Test Ann Marie";
  for (const good of ['ann osample test', "O'Sample Test, ANN", 'Osample ann']) assert.ok(nameFits(good, name), good);
  for (const bad of ['ann', 'ann ann', 'Ann Other', '', 'Osampl Ann']) assert.ok(!nameFits(bad, name), bad);
});
