// All data here is invented.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupLines, type TextLine } from '../src/import/pdf-text.ts';
import { parseHolidays, parseRosters, parseRunbook } from '../src/import/runbook.ts';
import type { Holiday, Issue } from '../src/import/types.ts';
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

/** Prints page columns larger, as the April 2026 book does. */
const larger = (lines: TextLine[]) => lines.map((l) => ({ ...l, items: l.items.map((i) => ({ ...i, x: i.x * 1.273, width: i.width * 1.273 })) }));

test('reads a book printed at another size, with letters clipped and a code only on the title page', () => {
  const plain = parseRunbook([title, duty(WEEK), runPage(1, RUN_7), runPage(2, RUN_51)]);
  const clipped = RUN_7.map((r): Item[] => r.map(([x, t]) => [x, t.replace('DRIVER OFF', 'RIVER OFF')]));
  const pages = [runPage(1, clipped), runPage(2, RUN_51)].map((p) => larger(p).map((l) => ({ ...l, text: l.text.replace('27-TST', 'ggt') })));
  const book = parseRunbook([page(1, [[[30, 'RUN BOOK No. 27-TST']]]), title, duty(WEEK), ...pages]);
  assert.deepEqual(book.issues, []);
  assert.equal(book.bookCode, '27-TST');
  assert.deepEqual(book.runDays, plain.runDays);
});

test('reads the other forms of a run line', () => {
  const run: Item[][] = [
    [[7, '7'], [68, 'MONDAY THROUGH FRIDAY EXCEPT HOLIDAY'], [650, 'ON DUTY TIME'], [754, '6h00']],
    [[109, 'Rpt'], [177, 'D1-D1'], [427, '600a'], [468, '615a']],
    [[618, '@6:47am Block #901 has 1 DHP D1-'], [755, 'R7']],
    [[38, '901'], [68, 'TAXI'], [141, '901'], [177, 'D1-R7'], [427, '615a'], [468, '625a'], [516, '0h10']],
    [[614, '@625am Block #1001 has 2 DHP'], [744, 'R7'], [752, '-D2'], [744, 'R7'], [752, '-D2']],
    [[38, '1001'], [71, '101'], [109, 'DH'], [135, '10123'], [177, 'R7-Aaa'], [427, '625a'], [468, '700a'], [516, '0h35']],
    [[68, 'DHP'], [177, 'Rte72: Aaa(735a)-D1(825a), WAIT, Rte50: R1(837a)-R7(847a)'], [427, '735a'], [468, '847a'], [516, '1h12']],
    [[68, 'DHCar'], [177, 'R7-D1'], [427, '850a'], [468, '900a'], [516, '0h10'], [564, '6h00']],
    [[68, 'PtTime'], [177, 'D1-D1'], [427, '900a'], [468, '1200p'], [516, '3h00'], [564, '0h00']],
    [[516, '2h07'], [564, '8h00'], [617, '100.00'], [665, '200.00'], [713, '300.00'], [760, '400.10']],
  ];
  const book = parseRunbook([title, duty(WEEK), runPage(1, run)]);
  assert.deepEqual(book.issues.map((i) => [i.severity, i.message.split(':')[0]!.slice(0, 30)]), [
    ['review', 'Deadhead has the trip number 1'], ['review', '"PtTime" is stored as duties a'], ['review', 'Printed driving total differs '],
  ]);
  assert.deepEqual(book.runDays[0]!.segments.map((s) => [s.kind, s.route, s.places.join('-'), s.leave, s.arrive]), [
    ['report', null, 'D1-D1', 360, 375], ['car', null, 'D1-R7', 375, 385], ['deadhead', '101', 'R7-Aaa', 385, 420],
    ['ride', '72', 'Aaa-D1', 455, 505], ['ride', '50', 'R1-R7', 517, 527], ['car', null, 'R7-D1', 530, 540], ['das', null, 'D1-D1', 540, 720],
  ]);
  const wrongRide = run.map((r): Item[] => r.map(([x, t]) => [x, t.replace('R7(847a)', 'R7(846a)')]));
  assert.match(errors([title, duty(WEEK), runPage(1, wrongRide)]), /Trip of run 7 not understood/);
  const unknown = run.map((r): Item[] => r.map(([x, t]) => [x, t.replace('TAXI', 'BOAT')]));
  assert.match(errors([title, duty(WEEK), runPage(1, unknown)]), /Trip of run 7 not understood/);
});

test('takes the holiday service from its words, not from the letter before them', () => {
  const issues: Issue[] = [];
  const table = (rows: Item[][]) => page(1, [[[50, 'HOLIDAY'], [250, 'DATE HOLIDAY IS OBSERVED'], [450, 'SERVICE LEVEL OPERATED']], ...rows]);
  const read = parseHolidays([
    table([
      [[50, 'First Day'], [250, 'Monday, March 1, 2027'], [450, 'B. Sunday/ Holiday']],
      [[50, 'Second Day'], [250, 'Tuesday, March 2, 2027'], [450, 'Weekday (Working)']],
      [[50, 'Third Day'], [250, 'Wednesday, March 3, 2027'], [450, 'A. Weekday']],
    ]),
    page(2, [[[50, 'DATE'], [250, 'DATE (REGULAR WORKDAY)'], [450, 'SERVICE LEVEL OPERATED']], [[50, 'Day After'], [250, 'Thursday, March 4, 2027'], [450, 'Sunday Schedule']]]),
  ], issues);
  assert.deepEqual(issues, []);
  assert.deepEqual(read.map((h) => h.service), ['sunday', 'weekday', 'weekday', 'sunday']);

  parseHolidays([table([[[50, 'First Day'], [250, 'Tuesday, March 1, 2027'], [450, 'A. Sunday/ Holiday']], [[50, 'Second Day'], [250, 'Tuesday, March 2, 2027'], [450, 'C. Special']]])], issues);
  assert.equal(issues.length, 2, 'a wrong weekday and an unknown service are errors');
});

test('reads a duty break down with the pay before the holidays, duties as assigned, and a wrong year', () => {
  const holidays: Holiday[] = [{ date: '2027-03-01', name: 'First Day', service: 'sunday' }, { date: '2027-03-04', name: 'Day After', service: 'sunday' }];
  const issues: Issue[] = [];
  const at = (cells: string[]): Item[] => cells.map((c, i) => [70 + i * 45, c]);
  const read = parseRosters([page(2, [
    [[300, 'DUTY BREAK DOWN']],
    [[565, '3/4/2027']],
    [...at(['DUTY', 'Sun', 'Mon', 'Tue', 'Wed', 'Thur', 'Fri', 'Sat', 'Working Hours', 'Weekly Pay']), [520, '03/01/28']],
    at(['7', 'OFF', '7', '7', '7', '7', '7', 'OFF', '40h00', '$1,000.00', '7', 'DAS']),
  ])], issues, holidays);
  assert.deepEqual(issues.map((i) => i.severity), ['review']);
  assert.deepEqual(read[0]!.week, [null, 7, 7, 7, 7, 7, null]);
  assert.deepEqual(read[0]!.holidays, [{ date: '2027-03-01', run: 7 }], 'the book gives no run for duties as assigned');
});

test('a run that its own roster does not work is for review, not an error', () => {
  const saturday = RUN_7.map((r, i): Item[] => (i === 0 ? [[7, '7'], [68, 'SATURDAY EXCEPT HOLIDAY'], [650, 'ON DUTY TIME'], [754, '2h20']] : r));
  const book = parseRunbook([title, duty(WEEK), runPage(1, RUN_7), runPage(2, saturday)]);
  assert.deepEqual(book.issues.map((i) => [i.severity, i.where]), [['review', 'run 7/saturday']]);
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
