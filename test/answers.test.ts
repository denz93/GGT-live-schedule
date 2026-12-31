// When the site may use an answer kept on the device. All data is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Schedule } from '../src/api/types.ts';
import { isFresh, isKept } from '../web/src/answers.ts';

const today = '2030-01-09';
const now = Date.parse('2030-01-09T20:00:00Z');
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const day = (date: string, markupConfirmedAt: string | null) => ({ date, markupConfirmedAt });
const fresh = (path: string, data: unknown, minutes: number, schedule: (Schedule & { savedAt: string }) | null = null) => isFresh(path, { data, savedAt: ago(minutes) }, today, now, schedule);

test('a day without a mark-up is asked for again soon, one with a mark-up after an hour', () => {
  for (const date of [today, '2030-01-10']) {
    assert.equal(fresh(`day?date=${date}`, day(date, null), 4), true);
    assert.equal(fresh(`day?date=${date}`, day(date, null), 6), false);
    assert.equal(fresh(`day?date=${date}`, day(date, ago(600)), 59), true);
    assert.equal(fresh(`day?date=${date}`, day(date, ago(600)), 61), false);
  }
  const unchecked = { ...day(today, ago(600)), markupUnchecked: 0 };
  assert.deepEqual([14, 16].map((m) => fresh(`day?date=${today}`, unchecked, m)), [true, false], 'the coordinator may correct it soon');
  assert.equal(fresh('day?date=2030-01-11', day('2030-01-11', null), 59), true, 'its mark-up is not due yet');
  assert.equal(fresh('day?date=2030-01-08', day('2030-01-08', null), 23 * 60), true, 'the past hardly changes');
});

test('a newer saved schedule tells that a mark-up came in or was corrected', () => {
  const schedule = (at: string | null, minutes: number) => ({ savedAt: ago(minutes), days: [{ ...day(today, at), holiday: null, service: null, signup: null, runList: 0 }], runLists: [], books: {} });
  const answer = day(today, ago(600));
  assert.equal(fresh(`day?date=${today}`, answer, 30, schedule(ago(600), 10)), true);
  assert.equal(fresh(`day?date=${today}`, answer, 30, schedule(ago(20), 10)), false);
  assert.equal(fresh(`day?date=${today}`, answer, 30, schedule(null, 40)), true, 'an older schedule knows less');
});

test('the analysis lasts a day, and the pages of the coordinator are never kept', () => {
  assert.equal(fresh('analysis', {}, 23 * 60), true);
  assert.equal(fresh('analysis', {}, 25 * 60), false);
  assert.equal(fresh('analysis', {}, -5), false, 'the clock of the device was changed');
  assert.deepEqual(['analysis', 'day?date=x', 'run?date=x&run=1', 'status', 'names'].map(isKept), [true, true, true, false, false]);
});
