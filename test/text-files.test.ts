// All data here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupLines, type TextLine } from '../src/import/pdf-text.ts';
import { parseRunbook } from '../src/import/runbook.ts';
import { parseSeniorityList } from '../src/import/seniority.ts';

type Item = [x: number, text: string];

function page(number: number, rows: Item[][]): TextLine[] {
  return groupLines(rows.flatMap((row, r) => row.map(([x, text]) => ({ x, y: 20 + r * 12, text, width: text.length * 5 }))), number);
}

const title = page(1, [
  [[50, 'HOLIDAY'], [250, 'DATE HOLIDAY IS OBSERVED'], [450, 'SERVICE LEVEL OPERATED']],
  [[50, 'Founders Day'], [250, 'Monday, March 1, 2027'], [450, 'A. Sunday/ Holiday']],
]);

const roster = (cells: string[]): Item[] => cells.map((c, i) => [70 + i * 45, c]);
const duty = (week: string[][]) => page(2, [
  [[300, 'DUTY BREAK DOWN']],
  [[300, 'EFFECTIVE: January 3, 2027']],
  [[500, '3/1/2027']],
  roster(['Duty', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']),
  ...week.map((w) => roster([...w, '40h00', '$1,000.00'])),
]);

const runPage = (number: number, rows: Item[][]) => page(number + 2, [
  [[0, 'Golden Gate Transit'], [350, 'Run Book report'], [640, 'Effective:'], [730, '01/03/2027']],
  [[0, 'Roster set:'], [82, '27-TST']],
  [[7, 'No'], [41, 'No'], [68, 'No'], [136, 'No'], [170, 'Between']],
  ...rows,
  [[0, 'HASTUS 2018 - test 12/01/2026 100p'], [734, 'Page'], [764, String(number)]],
]);

const RUN_7: Item[][] = [
  [[7, '7'], [68, 'MONDAY THROUGH FRIDAY EXCEPT HOLIDAY'], [650, 'ON DUTY TIME'], [754, '2h20']],
  [[109, 'Rpt'], [177, 'D1-D1'], [427, '1000p'], [468, '1015p']],
  [[38, '1001'], [71, '101'], [135, '01001'], [177, 'D1-Aaa-Bbb-'], [427, '1015p'], [463, '1115p'], [516, '1h00']],
  [[177, 'Ccc']],
  [[71, '101'], [109, 'DH'], [141, '1001'], [177, 'Ccc-R4'], [427, '1115p'], [463, '1130p'], [516, '0h15'], [564, '2h20']],
  [[71, 'DHP'], [177, 'Rte130: R4(1130p)-D1(1220x)'], [422, '1130p'], [463, '1220x'], [516, '0h50'], [564, '0h00']],
  [[516, '2h05'], [564, '8h00'], [617, '100.00'], [665, '200.00'], [713, '300.00'], [760, '400.10']],
  [[0, 'DRIVER OFF SATURDAY, SUNDAY and HOLIDAY']],
];
const RUN_51: Item[][] = [
  [[7, '51'], [68, 'MONDAY THROUGH FRIDAY EXCEPT HOLIDAY EXCEPT FRIDAY']],
  [[109, 'Rpt'], [177, 'D4-D4'], [427, '500a'], [468, '515a'], [564, '1h15']],
  [[38, '4001'], [71, '130'], [135, '30001'], [177, 'D4-Bbb-D1'], [427, '515a'], [468, '615a'], [516, '1h00'], [564, '0h00']],
  [[516, '1h00'], [564, '1h15'], [637, 'OPERATED BY EXTRA BOARD']],
];
const WEEK = [['7', 'OFF', '7', '7', '7', '7', '7', 'OFF', 'OFF']];

test('reads runs, rosters and holidays', () => {
  const book = parseRunbook([title, duty(WEEK), runPage(1, RUN_7), runPage(2, RUN_51)]);
  assert.deepEqual(book.issues, []);
  assert.equal(book.effectiveDate, '2027-01-03');
  assert.deepEqual(book.holidays, [{ date: '2027-03-01', name: 'Founders Day', service: 'sunday' }]);
  assert.deepEqual(book.rosters[0]!.week, [null, 7, 7, 7, 7, 7, null]);
  assert.deepEqual(book.rosters[0]!.holidays, [{ date: '2027-03-01', run: null }]);

  const [seven, xb] = book.runDays;
  assert.equal(seven!.start, 22 * 60);
  assert.equal(seven!.end, 24 * 60 + 20, 'x is after midnight');
  assert.deepEqual(seven!.payRates, ['100.00', '200.00', '300.00', '400.10']);
  assert.deepEqual(seven!.segments[1]!.places, ['D1', 'Aaa', 'Bbb', 'Ccc'], 'wrapped places are joined');
  assert.equal(seven!.segments[2]!.block, '1001', 'the block carries down');
  assert.deepEqual([seven!.segments[3]!.kind, seven!.segments[3]!.route, seven!.segments[3]!.places], ['ride', '130', ['R4', 'D1']]);

  assert.equal(xb!.operatedByExtraBoard, true);
  assert.deepEqual(xb!.weekdays, [1, 2, 3, 4]);
  assert.equal(xb!.payRates, null);
  assert.equal(xb!.onDuty, 75);
  assert.equal(xb!.startDivision, 4);
});

const errors = (pages: TextLine[][]) => parseRunbook(pages).issues.filter((i) => i.severity === 'error').map((i) => i.message).join('\n');

test('reports misreads instead of loading them', () => {
  const changed = (row: number, cell: number, text: string) => RUN_7.map((r, i) => (i === row ? r.map((c, j): Item => (j === cell ? [c[0], text] : c)) : r));
  assert.match(errors([title, duty(WEEK), runPage(1, changed(2, 5, '1116p'))]), /length does not match/);
  assert.match(errors([title, duty(WEEK), runPage(1, changed(6, 2, '1x0.00'))]), /Totals of run 7/);
  assert.match(errors([title, duty(WEEK), runPage(1, changed(4, 2, '1002'))]), /not on block/);
  assert.match(errors([title, duty(WEEK), runPage(1, changed(7, 0, 'DRIVER OFF FRIDAY and SATURDAY'))]), /Days off differ/);
  assert.match(errors([title, duty(WEEK), runPage(2, RUN_7)]), /Expected report page 1/);
  assert.match(errors([title, duty([['7', 'OFF', '8', '7', '7', '7', '7', 'OFF', 'OFF']]), runPage(1, RUN_7)]), /Works run 8/);
  assert.match(errors([duty(WEEK), runPage(1, RUN_7)]), /Holiday table not found/);
});

test('ignores remarks beside trips, and a clipped first letter in the page heading', () => {
  const remark: Item = [590, 'DH @ 11:15pm has 2 DHP'];
  const noted = RUN_7.flatMap((r, i) => (i === 4 ? [[...r, remark]] : i === 5 ? [[remark], r] : [r]));
  const clipped = runPage(1, noted).map((l) => ({ ...l, text: l.text.replace('Roster', 'oster') }));
  const plain = parseRunbook([title, duty(WEEK), runPage(1, RUN_7)]);
  const book = parseRunbook([title, duty(WEEK), clipped]);
  assert.deepEqual(book.issues, []);
  assert.equal(book.bookCode, '27-TST');
  assert.deepEqual(book.runDays, plain.runDays);
});

const seniority = (rows: Item[][]) => page(1, [[[225, 'FULL‐TIME SENIORITY LIST']], [[215, 'Signup Effective: January 3, 2027']], ...rows, [[50, 'Revised: 12/28/2026']]]);
const numeric = (rows: Item[][]) => page(2, [[[280, 'Numeric List']], [[245, 'Signup Effective: January 3, 2027']], ...rows]);

test('reads the seniority list and compares its two parts', () => {
  const list = seniority([
    [[69, '1'], [93, 'Example Ann B.'], [303, '1/2/2001'], [414, '7'], [497, 'SSH']],
    [[69, '2'], [93, 'Sample Bo'], [303, '1/2/2001'], [414, '1001']],
    [[69, '3'], [93, 'Test Cy'], [303, '3/4/2005'], [414, '199'], [497, 'SS']],
  ]);
  const bids = numeric([
    [[180, 'Division One']], [[203, '7'], [259, 'SSH'], [301, 'Example Ann B.']],
    [[180, 'D-1 Extra Board']], [[203, '1001'], [301, 'Sample Bo']],
  ]);
  const read = parseSeniorityList([list, bids]);
  assert.equal(read.revisedDate, '2026-12-28');
  assert.deepEqual(read.entries.map((e) => [e.seniority, e.name, e.bid, e.daysOff, e.group]), [
    [1, 'Example Ann B.', 7, 'SSH', 'regular'], [2, 'Sample Bo', 1001, null, 'extra_board'], [3, 'Test Cy', 199, 'SS', 'regular'],
  ]);
  assert.deepEqual(read.issues.map((i) => [i.severity, i.where]), [['review', 'run 199']]);

  const wrong = numeric([[[180, 'Division One']], [[203, '7'], [259, 'SS'], [301, 'Example Ann B.']]]);
  assert.ok(parseSeniorityList([list, wrong]).issues.some((i) => i.severity === 'error' && i.where === 'run 7'));
});
