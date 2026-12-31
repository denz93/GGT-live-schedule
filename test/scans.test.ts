// All data here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBoard, type Cell } from '../src/import/board.ts';
import { findRules, findSlope, straighten, type Gray } from '../src/import/images.ts';
import { fixName, parseMarkup, type MarkupPage } from '../src/import/markup.ts';
import { oneLetterApart, suggestDriver } from '../src/import/names.ts';
import type { OcrWord } from '../src/import/ocr.ts';

const line = (y: number, ...words: [number, string][]): OcrWord[] => words.map(([x0, text]) => ({ text, confidence: 95, x0, y0: y, x1: x0 + text.length * 20, y1: y + 30 }));

const rotation = (rows: OcrWord[][], day = 'Sunday'): MarkupPage => ({
  lines: [
    line(80, [960, 'Div01'], [1087, '-'], [1112, 'Rotation'], [1289, 'list'], [1360, 'result']),
    line(130, [34, 'Date:'], [146, '03/07/2027']),
    line(180, [34, 'D1'], [98, 'Mark-Up'], [265, day]),
    line(290, [34, 'Name'], [1219, 'Start'], [1497, 'Duty'], [1613, 'To'], [1971, 'End'], [2068, 'Em...'], [2295, 'Off'], [2364, 'Type']),
    ...rows,
    line(3000, [39, 'HASTUS'], [178, '2018.1']),
  ],
  rules: [250, 356, 505, 2980],
});
const ROWS = [
  line(400, [34, 'llla'], [176, 'Ann'], [2376, 'OFF']),
  line(450, [34, 'Sample'], [171, 'Bo'], [1187, '515a'], [1443, 'D1WP1'], [1613, 'div01'], [1922, '535p']),
  line(520, [34, 'Test'], [171, 'Cy'], [1166, '1145a'], [1443, 'D1WN1'], [1613, 'divO1'], [1904, '1200x']),
  line(570, [34, 'Example'], [174, 'Di'], [2082, 'X']),
  line(620, [34, 'Other'], [174, 'Ed']),
];
const open: MarkupPage = {
  lines: [
    line(80, [988, 'Workdays'], [1222, 'to'], [1281, 'Cover']), line(130, [37, 'Date:'], [164, '03/07/2027']),
    line(290, [244, 'Duty'], [379, 'From'], [861, 'Start'], [1160, 'End'], [1277, 'To']),
    line(400, [293, '22'], [377, 'div01'], [824, '448p'], [1102, '1253x'], [1278, 'div02']),
    line(3000, [39, 'HASTUS']),
  ],
  rules: [],
};

test('reads a mark-up', () => {
  const read = parseMarkup([rotation(ROWS), open]);
  assert.deepEqual(read.issues, []);
  assert.equal(read.serviceDate, '2027-03-07');
  assert.deepEqual(read.showUps.map((s) => [s.section, s.name, s.status, s.code, s.start, s.end]), [
    [1, 'Illa Ann', 'off', null, null, null],
    [1, 'Sample Bo', 'show_up', 'D1WP1', 315, 1055],
    [2, 'Test Cy', 'show_up', 'D1WN1', 705, 1440],
    [2, 'Example Di', 'unavailable', null, null, null],
    [2, 'Other Ed', 'blank', null, null, null],
  ]);
  assert.deepEqual(read.openRuns, [{ run: 22, fromDivision: 1, toDivision: 2, start: 1008, end: 1493 }]);
});

test('reads a mark-up with 24-hour times', () => {
  const show = (y: number, code: string, start: string, end: string) => line(y, [34, 'Sample'], [171, 'Bo'], [1187, start], [1443, code], [1613, 'div01'], [1922, end]);
  const runs: MarkupPage = { ...open, lines: open.lines.with(3, line(400, [293, '22'], [377, 'div01'], [824, '16:48'], [1102, '00:53'], [1278, 'div02'])) };
  const read = parseMarkup([rotation([show(400, 'D1WP1', '5:15', '17:35'), show(450, 'D1WP2', '13:00', '0:30')]), runs]);
  assert.deepEqual(read.issues, []);
  assert.deepEqual(read.showUps.map((s) => [s.status, s.start, s.end]), [['show_up', 315, 1055], ['show_up', 780, 1470]]);
  assert.deepEqual(read.openRuns, [{ run: 22, fromDivision: 1, toDivision: 2, start: 1008, end: 1493 }]);

  const mixed = parseMarkup([rotation([show(400, 'D1WP1', '5:15a', '5:35p'), show(450, 'D1WP2', '7:00', '19:00')]), open]);
  assert.deepEqual(mixed.showUps.map((s) => [s.start, s.end]), [[315, 1055], [420, 1140]]);
  assert.deepEqual(mixed.issues.map((i) => [i.severity, i.message]), [['review', '7:00 has no a or p, so it was read as a 24-hour time']]);
});

test('reads the weekday mark-up, with other codes and columns', () => {
  const page = rotation([
    line(400, [34, 'Sample'], [171, 'Bo'], [1090, 'D1P0O2'], [1340, '04:30'], [1613, 'div0o1'], [1922, '17:00']),
    line(450, [34, 'Test'], [171, 'Cy'], [1090, 'D1PO0O1'], [1340, '05:00'], [1613, 'div01'], [1922, '17:00']),
    line(500, [34, 'Example'], [174, 'Di'], [2082, '*']),
    line(550, [34, 'Other'], [174, 'Ed'], [1090, 'D1NP1'], [1340, '12:00'], [1613, 'div01'], [1922, '22:00']),
  ]);
  page.lines[2] = line(180, [34, 'D1'], [98, 'Mark'], [180, 'Up'], [265, 'Sunday']);
  page.lines[3] = line(290, [34, 'Name'], [1120, 'Duty'], [1390, 'Start'], [1613, 'To'], [1971, 'End'], [2068, 'Em...'], [2295, 'Off'], [2364, 'Type']);
  const runs: MarkupPage = { ...open, lines: open.lines.with(3, line(400, [293, '22'], [377, 'div0o1'], [824, '16:17'], [1102, '24:53'], [1278, 'divO4'])) };
  const read = parseMarkup([page, runs]);
  assert.deepEqual(read.issues, []);
  assert.deepEqual(read.showUps.map((s) => [s.name, s.status, s.code, s.start, s.end]), [
    ['Sample Bo', 'show_up', 'D1P02', 270, 1020], ['Test Cy', 'show_up', 'D1P01', 300, 1020],
    ['Example Di', 'unavailable', null, null, null], ['Other Ed', 'show_up', 'D1NP1', 720, 1320],
  ]);
  assert.deepEqual(read.openRuns, [{ run: 22, fromDivision: 1, toDivision: 4, start: 977, end: 1493 }]);
});

test('reads show-up codes with a letter O beside or instead of a zero', () => {
  const codes = ['D1PO01', 'D1P0O2', 'D1PO0O3', 'D1P04', 'D1P05', 'D1P06', 'D1P07', 'D1P08', 'D1P09', 'D1P1O'];
  const read = parseMarkup([rotation(codes.map((code, i) => line(400 + i * 50, [34, 'Sample'], [171, 'Bo'], [1187, '05:00'], [1443, code], [1613, 'div01'], [1922, '17:00']))), open]);
  assert.deepEqual(read.issues.filter((i) => i.severity === 'error'), []);
  assert.deepEqual(read.showUps.map((s) => s.code), ['D1P01', 'D1P02', 'D1P03', 'D1P04', 'D1P05', 'D1P06', 'D1P07', 'D1P08', 'D1P09', 'D1P10']);
});

test('flags a mark-up that does not add up', () => {
  const messages = (pages: MarkupPage[]) => parseMarkup(pages).issues.map((i) => i.message).join('\n');
  assert.match(messages([rotation(ROWS, 'Monday')]), /not a Mon/);
  assert.match(messages([rotation([line(400, [34, 'Sample'], [171, 'Bo'], [1187, '515a'], [1443, 'D1WP1'])])]), /incomplete/);
  assert.match(messages([rotation([line(400, [34, 'Sample'], [171, 'Bo'], [1187, '515a'], [1443, 'D1WP2'], [1922, '535p'])])]), /No show-up with code D1WP1/);
  assert.match(messages([rotation([line(400, [34, 'Sample'], [171, 'Bo'], [1187, '5I5a'])])]), /Not understood/);
});

test('repairs a capital I read as l', () => {
  assert.equal(fixName('llla lan'), 'Illa Ian');
  assert.equal(fixName('Sample Bo ll'), 'Sample Bo ll');
});

const row = (...texts: string[]): Cell[] => texts.map((text) => ({ text, confidence: 95 }));
const board = (...rows: Cell[][]) => parseBoard([[row('', 'Division 1 Seniority', '', '12/27/2026'), row('Sen.', 'Name', 'Days off', ''), ...rows]]);

test('reads the hold-down list without the reason for an absence', () => {
  const read = board(
    row('1', 'Sample, Bo', 'SS', ''), row('2', 'Example, Ann', '', '36 SSH TEN'), row('3', 'Test, Cy', '', 'Vac. 2-Jan. (SS)'),
    row('4', 'Other, Ed', '', 'Nights TF'), row('', '', '', ''), row('', 'D1 Night Board Seniority', '', ''), row('4', 'Other, Ed', 'TF', ''),
  );
  assert.deepEqual(read.issues, []);
  assert.equal(read.listDate, '2026-12-27');
  assert.deepEqual(read.entries.map((e) => [e.position, e.status, e.daysOff, e.holdDownRun, e.until, e.untilFurtherNotice, e.nightBoard]), [
    [1, 'available', 'SS', null, null, false, false], [2, 'hold_down', 'SSH', 36, null, true, false],
    [3, 'unavailable', 'SS', null, '2027-01-02', false, false], [4, 'nights', 'TF', null, null, false, false], [4, 'nights', 'TF', null, null, false, true],
  ]);
  assert.doesNotMatch(JSON.stringify(read), /vac/i);
  assert.doesNotMatch(JSON.stringify(board(row('1', 'Sample, Bo', '', 'Some private reason TFN (SS)'))), /private/i);
});

test('flags a hold-down list that does not agree with itself', () => {
  const messages = (...rows: Cell[][]) => board(...rows).issues.map((i) => i.message).join('\n');
  assert.match(messages(row('4', 'Other, Ed', '', 'Nights TF')), /not found on the night board/);
  assert.match(messages(row('4', 'Other, Ed', '', 'NOVX')), /Not found in division 2/);
  assert.match(messages(row('4', 'Other, Ed', 'QQ', '')), /Days off not understood/);
  assert.equal(board(row('3', 'Aa, Bb', 'SS', ''), row('a', 'Cc, Dd', 'SS', ''), row('5', 'Ee, Ff', 'SS', '')).entries[1]!.position, 4);
});

test('suggests a driver only when one fits', () => {
  const drivers = [{ id: '1', name: 'Sample JR Bo Lee' }, { id: '2', name: 'Example Ann' }, { id: '3', name: 'Example Ann Marie' }, { id: '4', name: 'Double-Name Cy' }];
  assert.equal(suggestDriver('Sample, Bo', drivers), '1');
  assert.equal(suggestDriver('Sanple, Bo', drivers), '1');
  assert.equal(suggestDriver('Example, Ann', drivers), null);
  assert.equal(suggestDriver('Double, Cy', drivers), '4');
  assert.equal(suggestDriver('Nobody, Here', drivers), null);
  assert.equal(oneLetterApart('marin', 'martin'), true);
  assert.equal(oneLetterApart('bo', 'jo'), false);
});

test('finds rules on a turned page', () => {
  const width = 1000;
  const height = 400;
  const image: Gray = { width, height, data: new Uint8Array(width * height).fill(255) };
  for (const top of [100, 200, 300]) for (let x = 0; x < width; x++) for (const t of [0, 1]) image.data[(top + t + Math.round(0.005 * (x - 500))) * width + x] = 0;
  const slope = findSlope(image);
  assert.ok(Math.abs(slope - 0.005) <= 0.0005, String(slope));
  assert.equal(findRules(straighten(image, slope), 'rows', 100, 900, 0.8, 130, 2).length, 3);
});
