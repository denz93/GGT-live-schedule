import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pemLines } from '../src/import/db.ts';
import { divisionOf, nameKey, parseDate, parseDayMonth, parseDaysOff, parseDuration, parseMoney, parseTime } from '../src/import/values.ts';

test('times', () => {
  assert.equal(parseTime('437a'), 277);
  assert.equal(parseTime('1200p'), 720);
  assert.equal(parseTime('1200a'), 0);
  assert.equal(parseTime('1200x'), 1440);
  assert.equal(parseTime('1253x'), 1493);
  for (const bad of ['1360p', '000a', '1300p', '437', '43p7', '']) assert.equal(parseTime(bad), null, bad);
});

test('durations and money', () => {
  assert.equal(parseDuration('13h47'), 827);
  assert.equal(parseDuration('1h75'), null);
  assert.equal(parseMoney('$1,234.50'), '1234.50');
  assert.equal(parseMoney('OPERATED'), null);
});

test('dates', () => {
  assert.equal(parseDate('01/10/2027'), '2027-01-10');
  assert.equal(parseDate('Friday, December 25, 2026'), '2026-12-25');
  assert.equal(parseDate('2/30/2027'), null);
  assert.equal(parseDayMonth('2-Jan', '2026-12-27'), '2027-01-02');
  assert.equal(parseDayMonth('30-Dec', '2026-12-27'), '2026-12-30');
});

test('days off', () => {
  assert.deepEqual(parseDaysOff('SSH'), { weekdays: [6, 0], holidays: true });
  assert.deepEqual(parseDaysOff('TF'), { weekdays: [4, 5], holidays: false });
  assert.equal(parseDaysOff('XX'), null);
});

test('divisions', () => {
  assert.equal(divisionOf('D3'), 3);
  assert.equal(divisionOf('(G2)'), 2);
  assert.equal(divisionOf('R7'), null);
  assert.equal(divisionOf('R11'), null);
});

test('name keys ignore what a scan cannot show', () => {
  assert.equal(nameKey('Illa, Ann'), nameKey('llla Ann'));
  assert.equal(nameKey('Peña José'), nameKey('Pena Jose'));
  assert.notEqual(nameKey('Dana Fox'), nameKey('Dana Cox'));
});

test('a certificate survives being pasted into one line', () => {
  const body = 'A'.repeat(64) + '\n' + 'B'.repeat(64) + '\n' + 'C'.repeat(10);
  const pem = `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`;
  for (const text of [pem, pem.replaceAll('\n', ' '), pem.replaceAll('\n', '\\n'), pem.replaceAll('\n', ''), `"${pem}"`, pem.replaceAll('\n', '\r\n')]) assert.equal(pemLines(text), pem);
  assert.equal(pemLines(pem + pem), pem + pem);
  assert.throws(() => pemLines('AAAA'), /BEGIN and END/);
});
