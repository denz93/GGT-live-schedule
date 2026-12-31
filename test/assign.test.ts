import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Run, ShowUpRow } from '../src/api/types.ts';
import { possibleRuns } from '../src/assign.ts';

const open = (run: number, start: number, startDivision = 1, more: Partial<Run> = {}): Run =>
  ({ run, start, end: start + 500, startDivision, endDivision: startDivision, onDuty: null, cost: null, open: true, ...more });
const driver = (name: string, start: number | null, division = 1): ShowUpRow =>
  ({ division, section: 1, name, status: start === null ? 'off' : 'show_up', code: null, start, end: start === null ? null : start + 600 });
const given = (runs: Run[], showUps: ShowUpRow[]) => Object.fromEntries(possibleRuns({ runs, showUps }).map((p) => [p.run.run, p.driver.name]));

test('open runs go down the list by start time', () => {
  assert.deepEqual(given([open(2, 400), open(1, 300), open(3, 500, 1, { open: false })], [driver('Off', null), driver('A', 300), driver('B', 290), driver('C', 280)]), { 1: 'A', 2: 'B' });
});

test('a driver who shows up after the start is passed over, and is first for the next run', () => {
  assert.deepEqual(given([open(1, 350), open(2, 355), open(3, 365), open(4, 380)], [driver('Late', 360), driver('Later', 375), driver('A', 280), driver('B', 210), driver('C', 200)]),
    { 1: 'A', 2: 'B', 3: 'Late', 4: 'Later' });
});

test('each division covers its own runs first, and only then helps another, the nearest first', () => {
  const drivers = [driver('A1', 300), driver('A2', 300), driver('B1', 300, 2), driver('B2', 300, 2), driver('C1', 300, 3), driver('C2', 300, 3)];
  assert.deepEqual(given([open(41, 310, 4), open(42, 320, 4), open(43, 330, 4), open(11, 400)], drivers), { 11: 'A1', 41: 'A2', 42: 'B1', 43: 'B2' });
  assert.deepEqual(given([open(31, 310, 3), open(32, 320, 3), open(33, 330, 3)], drivers), { 31: 'C1', 32: 'C2', 33: 'B1' });
});

test('night runs are for the drivers who show up from 11:00 a.m. on', () => {
  assert.deepEqual(given([open(1, 659), open(2, 660), open(3, 900)], [driver('Day 1', 300), driver('Day 2', 310), driver('Night', 660)]), { 1: 'Day 1', 2: 'Night' });
});

test('nothing without show-ups', () => assert.deepEqual(given([open(1, 300)], []), {}));
