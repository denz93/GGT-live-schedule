// Runs only when TEST_DATABASE_URL names an empty PostgreSQL 18 database. All data is invented.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Client } from 'pg';
import { connect, migrate } from '../src/import/db.ts';
import { loadExtracted } from '../src/import/load.ts';
import type { Board, Markup, RunDay, Runbook, SeniorityList } from '../src/import/types.ts';

const url = process.env.TEST_DATABASE_URL;
const options = { skip: url ? false : 'TEST_DATABASE_URL is not set' };
let db: Client;

before(async () => {
  if (!url) return;
  db = await connect({ DATABASE_URL: url });
  const used = await db.query(`SELECT FROM pg_tables WHERE schemaname = 'public'`);
  if (used.rowCount) throw new Error('TEST_DATABASE_URL must name an empty database.');
  await migrate(db);
});
after(async () => {
  await db?.end();
});

const run = (no: number, dayType: RunDay['dayType'], more: Partial<RunDay> = {}): RunDay => ({
  run: no, dayType, weekdays: dayType === 'weekday' ? [1, 2, 3, 4, 5] : [dayType === 'sunday' ? 0 : 6], operatedByExtraBoard: false,
  start: 300, end: 800, startPlace: 'D1', endPlace: 'D1', startDivision: 1, endDivision: 1, onDuty: 480, spread: 500, spreadExtra: 20,
  driving: 400, paid: 480, payRates: ['10.00', '20.00', '30.00', '40.50'],
  segments: [{ kind: 'trip', block: '1001', route: '101', trip: '01001', places: ['D1', 'Aaa'], leave: 300, arrive: 400 }], ...more,
});
const book = (effectiveDate: string, runDays: RunDay[]): Runbook => ({
  kind: 'runbook', bookCode: 'TEST', effectiveDate, printed: null, holidays: [{ date: '2027-03-01', name: 'Founders Day', service: 'sunday' }],
  places: [{ code: 'Aaa', name: 'A Street' }], rosters: [{ roster: 7, division: 1, groupRelief: false, week: [null, 7, 7, 7, 7, 7, null], holidays: [{ date: '2027-03-01', run: null }] }],
  runDays, issues: [],
});
const xb = { operatedByExtraBoard: true, payRates: null, weekdays: [1, 2, 3, 4] };
const sha = (c: string) => c.repeat(64);
const runs = async (day: string) => (await db.query('SELECT run_no, start_min, cost, extra_board, is_open FROM runs_on($1)', [day])).rows;

test('loads files and answers what runs on a day', options, async () => {
  const first = book('2027-01-03', [run(7, 'weekday'), run(7, 'sunday'), run(51, 'weekday', xb), run(99, 'weekday', xb)]);
  const loaded = await loadExtracted(db, first, sha('a'), { confirm: true });
  assert.equal(loaded.created, true);
  assert.equal((await loadExtracted(db, first, sha('a'), { confirm: true })).created, false, 'the same file twice changes nothing');
  assert.equal((await db.query('SELECT FROM run_day')).rowCount, 4);

  const list: SeniorityList = {
    kind: 'seniority', effectiveDate: '2027-01-03', revisedDate: null, issues: [], entries: [
      { seniority: 1, name: 'Example Ann Marie', seniorityDate: '2001-01-02', bid: 99, daysOff: 'SS', division: 1, group: 'regular' },
      { seniority: 2, name: 'Sample Bo', seniorityDate: '2002-01-02', bid: 1001, daysOff: null, division: 1, group: 'extra_board' },
    ],
  };
  await loadExtracted(db, list, sha('b'), { confirm: true });

  assert.deepEqual((await runs('2027-02-04')).map((r) => [r.run_no, r.cost, r.extra_board]), [[7, '40.50', false], [51, null, true], [99, null, false]], 'the bid wins over the book for run 99');
  assert.deepEqual((await runs('2027-02-05')).map((r) => r.run_no), [7], 'no Friday service');
  assert.deepEqual((await runs('2027-03-01')).map((r) => r.run_no), [7], 'a holiday Monday runs Sunday service');
  assert.equal((await db.query(`SELECT day_type FROM service_on('2027-03-01')`)).rows[0].day_type, 'sunday');
  assert.deepEqual(await runs('2027-01-02'), [], 'before the first sign-up');
});

test('keeps a scan hidden until it is confirmed', options, async () => {
  const markup: Markup = {
    kind: 'markup', serviceDate: '2027-02-04', issues: [],
    showUps: [{ division: 1, position: 1, section: 1, name: 'Sample Bo', status: 'show_up', code: 'D1WP1', start: 315, end: 1055 }],
    openRuns: [{ run: 7, fromDivision: 1, toDivision: 1, start: 310, end: 800 }, { run: 900, fromDivision: 2, toDivision: 2, start: 600, end: 900 }],
  };
  const { sourceFileId } = await loadExtracted(db, markup, sha('c'), { confirm: false });
  assert.ok((await runs('2027-02-04')).every((r) => !r.is_open));
  const issues = await db.query('SELECT location, message FROM import_issue WHERE source_file_id = $1 ORDER BY seq', [sourceFileId]);
  assert.deepEqual(issues.rows.map((r) => r.message), ['Times or divisions differ from the runbook', 'Open run is not in the runbook for this day']);

  await db.query('UPDATE source_file SET confirmed_at = now() WHERE id = $1', [sourceFileId]);
  assert.deepEqual((await runs('2027-02-04')).filter((r) => r.is_open).map((r) => [r.run_no, r.start_min, r.cost]), [[7, 310, '40.50'], [900, 600, null]]);
  assert.ok((await runs('2027-02-03')).every((r) => !r.is_open), 'a mark-up is only for its own day');
});

test('suggests names but does not use them', options, async () => {
  const entry = { division: 1, nightBoard: false, daysOff: 'SS', status: 'available', holdDownRun: null, otherDivision: null, until: null, untilFurtherNotice: false } as const;
  const board: Board = { kind: 'board', listDate: '2027-02-01', issues: [], entries: [{ ...entry, position: 1, name: 'Example, Ann' }, { ...entry, position: 2, name: 'Nobody, Here' }] };
  const { unmatchedNames } = await loadExtracted(db, board, sha('d'), { confirm: false });
  assert.deepEqual(unmatchedNames, ['Nobody, Here']);
  const alias = await db.query(`SELECT d.name, a.confirmed FROM driver_alias a JOIN driver d ON d.id = a.driver_id WHERE a.printed_name = 'Example, Ann'`);
  assert.deepEqual(alias.rows, [{ name: 'Example Ann Marie', confirmed: false }]);
});

test('a new sign-up takes over on its date, and a file with errors is refused', options, async () => {
  await loadExtracted(db, book('2027-06-06', [run(8, 'weekday')]), sha('e'), { confirm: true });
  assert.deepEqual((await runs('2027-06-04')).map((r) => r.run_no), [7]);
  assert.deepEqual((await runs('2027-06-07')).map((r) => r.run_no), [8]);
  assert.deepEqual((await db.query(`SELECT start_date::text, end_date::text FROM signup_on('2027-06-05')`)).rows, [{ start_date: '2027-01-03', end_date: '2027-06-05' }]);
  assert.equal((await db.query(`SELECT source_for('seniority', '2027-06-07') AS id`)).rows[0].id, null, 'bids do not carry over');
  assert.equal((await db.query(`SELECT source_for('board', '2027-06-07') AS id`)).rows[0].id, null);
  await assert.rejects(loadExtracted(db, book('2027-07-05', [run(9, 'weekday')]), sha('f'), { confirm: true }), /signup_starts_on_sunday/);
  const broken = { ...book('2027-07-04', [run(9, 'weekday')]), issues: [{ severity: 'error' as const, where: 'run 9', message: 'Misread' }] };
  await assert.rejects(loadExtracted(db, broken, sha('f'), { confirm: true }), /Misread/);
  const twice = book('2027-07-04', [run(9, 'weekday'), run(9, 'weekday')]);
  await assert.rejects(loadExtracted(db, twice, sha('f'), { confirm: true }));
  assert.equal((await db.query('SELECT FROM source_file WHERE sha256 = $1', [sha('f')])).rowCount, 0, 'nothing is left behind');
});
