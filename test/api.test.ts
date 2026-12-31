// Runs only when TEST_DATABASE_URL is set. Uses a schema of its own, removed at the end. All data is invented.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Client } from 'pg';
import { serve } from '../src/api/http.ts';
import { coordinatorLogin, driverLogin } from '../src/api/login.ts';
import { closePool } from '../src/api/pool.ts';
import { mainRoutes } from '../src/api/routes.ts';
import type { Analysis, Day, Known, Plan, RunDetail, Schedule, Status } from '../src/api/types.ts';
import { connect } from '../src/import/db.ts';
import { loadExtracted } from '../src/import/load.ts';
import type { RunDay } from '../src/import/types.ts';
import { savedDay, savedRun } from '../web/src/schedule.ts';

const url = process.env.TEST_DATABASE_URL;
const options = { skip: url ? false : 'TEST_DATABASE_URL is not set' };
const SCHEMA = 'api_test';
const PASSWORD = 'an-invented-password';
let db: Client;

const routes = { ...mainRoutes, 'POST /api/login': driverLogin, 'POST /api/coordinator/login': coordinatorLogin };
async function call<T = Record<string, any>>(method: string, path: string, more: { token?: string; body?: unknown; origin?: string } = {}) {
  const response = await serve(new Request(`http://api.test/api/${path}`, {
    method,
    headers: { ...(more.token ? { authorization: `Bearer ${more.token}` } : {}), ...(more.origin ? { origin: more.origin } : {}) },
    ...(more.body === undefined ? {} : { body: typeof more.body === 'string' ? more.body : JSON.stringify(more.body) }),
  }), routes);
  return { status: response.status, headers: response.headers, body: (response.status === 204 ? null : await response.json()) as T };
}
const logIn = (name: string, seniority: number) => call('POST', 'login', { body: { name, seniority } });
const coordinator = async () => (await call('POST', 'coordinator/login', { body: { password: PASSWORD } })).body.token as string;

const run = (no: number, dayType: RunDay['dayType'], more: Partial<RunDay> = {}): RunDay => ({
  run: no, dayType, weekdays: dayType === 'weekday' ? [1, 2, 3, 4, 5] : [dayType === 'sunday' ? 0 : 6], operatedByExtraBoard: false,
  start: 300, end: 800, startPlace: 'D1', endPlace: 'D1', startDivision: 1, endDivision: 1, onDuty: 480, spread: 500, spreadExtra: 20,
  driving: 400, paid: 480, payRates: ['10.00', '20.00', '30.00', '40.50'],
  segments: [{ kind: 'trip', block: '1001', route: '101', trip: '01001', places: ['D1', '(Aaa)'], leave: 300, arrive: 400 }], ...more,
});

before(async () => {
  if (!url) return;
  db = await connect({ DATABASE_URL: url });
  await db.query(`CREATE SCHEMA ${SCHEMA}`);
  await db.query(`SET search_path = ${SCHEMA}`);
  const own = new URL(url);
  own.searchParams.set('options', `-c search_path=${SCHEMA}`);
  Object.assign(process.env, { DATABASE_URL: own.href, TOKEN_SECRET: 'invented-secret-'.repeat(3), COORDINATOR_PASSWORD: PASSWORD, ALLOWED_ORIGINS: 'https://site.test' });
});
after(async () => {
  await closePool();
  await db?.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await db?.end();
});

test('a new database is set up by the coordinator', options, async () => {
  const token = await coordinator();
  assert.deepEqual((await call('GET', 'status', { token })).body, { ready: false, files: [], waiting: [], signups: [] });
  const early = await logIn('Sample Bo', 2);
  assert.equal(early.status, 503);
  assert.match(early.body.error, /not set up/);
  assert.equal((await call('POST', 'setup', { token })).body.applied.length, 4);
  assert.equal((await call('POST', 'setup', { token })).body.applied.length, 0);

  await loadExtracted(db, {
    kind: 'runbook', bookCode: 'TEST', effectiveDate: '2020-01-05', printed: null, issues: [], holidays: [],
    places: [{ code: 'Aaa', name: 'A Street' }], rosters: [{ roster: 7, division: 1, groupRelief: false, week: [null, 7, 7, 7, 7, 7, null], holidays: [] }],
    runDays: [run(7, 'weekday'), run(8, 'weekday', { start: 900, end: 1500, startDivision: 2 }), run(51, 'weekday', { operatedByExtraBoard: true, payRates: null })],
  }, 'a'.repeat(64), { confirm: true });
  await loadExtracted(db, {
    kind: 'seniority', effectiveDate: '2099-01-04', revisedDate: null, issues: [], entries: [
      { seniority: 1, name: 'Example Ann Marie', seniorityDate: '2001-01-02', bid: 7, daysOff: 'SS', division: 1, group: 'regular' },
      { seniority: 2, name: 'Sample Bo', seniorityDate: '2002-01-02', bid: 1001, daysOff: null, division: 1, group: 'extra_board' },
    ],
  }, 'b'.repeat(64), { confirm: true });
});

test('only drivers on the list get in, and guessing is slowed down', options, async () => {
  const good = await logIn('bo sample', 2);
  assert.equal(good.status, 200, 'the first list to come counts while there is none yet');
  assert.equal(good.body.driver.name, 'Sample Bo');
  assert.ok(!JSON.stringify(good.body).includes('2002'), 'the seniority date is personal');

  const wrong = await logIn('Example Ann', 2);
  const nobody = await logIn('Nobody Here', 2);
  assert.deepEqual([wrong.status, nobody.status], [401, 401]);
  assert.equal(wrong.body.error, nobody.body.error);
  for (let i = 0; i < 9; i++) await logIn(i % 2 ? 'Ann Marie Example' : 'Example Marie', 50 + i);
  assert.equal((await logIn('Example Ann', 1)).status, 429, 'other spellings of one name count together');
  assert.equal((await logIn('Sample Bo', 2)).status, 200);
});

test('the number of the list in effect and of the next one both count', options, async () => {
  const day = async (offset: number) => (await db.query(`SELECT (current_date - extract(dow FROM current_date)::int + $1::int)::text AS d`, [offset])).rows[0].d as string;
  const list = async (effectiveDate: string, sha: string, entries: [number, string][]) => loadExtracted(db, {
    kind: 'seniority', effectiveDate, revisedDate: null, issues: [],
    entries: entries.map(([seniority, name], i) => ({ seniority, name, seniorityDate: '2001-01-02', bid: 1001 + i, daysOff: null, division: 1, group: 'extra_board' as const })),
  }, sha.repeat(64), { confirm: true });
  // Undone at the end, so that the other tests keep their own sign-ups.
  try {
    await list(await day(-14), '1', [[31, 'Retired Rae'], [32, 'Sample Bo']]);
    await list(await day(-7), '2', [[41, 'Gone Gil'], [42, 'Sample Bo']]);
    await list(await day(14), '3', [[51, 'Fresh Fay'], [52, 'Sample Bo']]);
    const status = async (name: string, n: number) => (await logIn(name, n)).status;
    assert.deepEqual([await status('Sample Bo', 42), await status('Sample Bo', 52), await status('Fresh Fay', 51), await status('Gone Gil', 41)], [200, 200, 200, 200]);
    assert.deepEqual([await status('Sample Bo', 32), await status('Retired Rae', 31), await status('Sample Bo', 2)], [401, 401, 401], 'neither the list before nor the one after next');
  } finally {
    await db.query(`DELETE FROM source_file WHERE sha256 IN (repeat('1', 64), repeat('2', 64), repeat('3', 64))`);
    await db.query('DELETE FROM login_failure');
  }
});

test('nothing is shown without a login, and drivers cannot do what a coordinator does', options, async () => {
  const { token } = (await logIn('Sample Bo', 2)).body;
  for (const path of ['day?date=2027-02-01', 'run?date=2027-02-01&run=7', 'schedule', 'analysis', 'plan?from=2027-02-01&to=2027-02-02', 'status', 'names', 'file?id=1', 'known?sha256=x']) {
    assert.equal((await call('GET', path)).status, 401, path);
    assert.equal((await call('GET', path, { token: `${token}x` })).status, 401, path);
  }
  const [body, signature] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), role: 'coordinator' })).toString('base64url');
  assert.equal((await call('GET', 'status', { token: `${forged}.${signature}` })).status, 401);
  for (const [method, path] of [['GET', 'file?id=1'], ['POST', 'file'], ['GET', 'names'], ['POST', 'names'], ['POST', 'setup'], ['POST', 'signup-end']] as const) {
    assert.equal((await call(method, path, { token, ...(method === 'POST' ? { body: {} } : {}) })).status, 403, path);
  }
  assert.equal((await call('POST', 'coordinator/login', { body: { password: 'wrong' } })).status, 401);
});

test('answers carry the CORS headers for the site only', options, async () => {
  const site = await call('GET', 'day', { origin: 'https://site.test' });
  assert.equal(site.status, 401);
  assert.equal(site.headers.get('access-control-allow-origin'), 'https://site.test');
  assert.equal((await call('GET', 'day', { origin: 'https://other.test' })).headers.get('access-control-allow-origin'), null);
  assert.equal((await call('OPTIONS', 'day', { origin: 'https://site.test' })).status, 204);
});

test('a corrected mark-up shows up for drivers, and can be corrected again', options, async () => {
  const token = await coordinator();
  const driver = (await logIn('Sample Bo', 2)).body.token as string;
  const day = async () => (await call<Day>('GET', 'day?date=2027-02-01', { token: driver })).body;
  const before = await day();
  assert.deepEqual([before.markupConfirmedAt, before.runs.map((r) => [r.run, r.cost, r.open])], [null, [[7, '40.50', false], [51, null, false], [8, '40.50', false]]]);

  const markup = {
    kind: 'markup', serviceDate: '2027-02-01',
    showUps: [{ division: 1, section: 1, name: 'Sample Bo', status: 'show_up', code: 'D1WP1', start: 315, end: 1055, secret: 'x' }, { division: 2, section: 1, name: 'Sample, Bo Q', status: 'off' }],
    openRuns: [{ run: 7, fromDivision: 1, toDivision: 1, start: 310, end: 800 }, { run: 900, fromDivision: 2, toDivision: 2, start: 600, end: 900 }],
  };
  const send = (data: unknown) => call('POST', 'upload', { token, body: { sha256: 'c'.repeat(64), data } });
  const broken = await send({ ...markup, openRuns: [{ ...markup.openRuns[0], end: 100 }] });
  assert.equal(broken.status, 422);
  assert.match(broken.body.error, /Open run 7/);

  const first = await send(markup);
  assert.equal(first.body.result, 'live');
  assert.equal((await send(markup)).body.result, 'known');
  let shown = await day();
  assert.ok(shown.markupConfirmedAt);
  assert.deepEqual(shown.runs.filter((r) => r.open).map((r) => [r.run, r.start, r.onDuty, r.cost]), [[7, 310, 480, '40.50'], [900, 600, null, null]]);
  assert.deepEqual(shown.showUps.map((s) => [s.name, s.status, s.start]), [['Sample Bo', 'show_up', 315], ['Sample, Bo Q', 'off', null]]);

  await send({ ...markup, openRuns: [] });
  assert.equal((await day()).runs.filter((r) => r.open).length, 0);
  await send(markup);
  shown = await day();
  assert.equal(shown.runs.filter((r) => r.open).length, 2, 'going back to an earlier version works');

  const detail = (await call<RunDetail>('GET', 'run?date=2027-02-01&run=7', { token: driver })).body;
  assert.deepEqual(detail.book?.segments[0]?.places, [{ code: 'D1', name: null, relief: false }, { code: 'Aaa', name: 'A Street', relief: true }]);
  assert.equal((await call<RunDetail>('GET', 'run?date=2027-02-01&run=900', { token: driver })).body.book, null);
  assert.equal((await call('GET', 'run?date=2027-02-01&run=12', { token: driver })).status, 404);
});

test('the schedule to save has the same runs as each day, and names nobody', options, async () => {
  const { token } = (await logIn('Sample Bo', 2)).body;
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const markup = { kind: 'markup', serviceDate: at(3), openRuns: [{ run: 900, fromDivision: 2, toDivision: 2, start: 600, end: 900 }],
    showUps: [{ division: 1, section: 1, name: 'Sample Bo', status: 'off' }] };
  assert.equal((await call('POST', 'upload', { token: await coordinator(), body: { sha256: 'f'.repeat(64), data: markup } })).status, 200);
  try {
    const saved = (await call<Schedule>('GET', 'schedule', { token })).body;
    assert.ok(!JSON.stringify(saved).includes('Sample'));
    assert.ok(saved.days.length > 120);
    for (const date of Array.from({ length: 9 }, (_, i) => at(i))) {
      const { showUps: _, ...live } = (await call<Day>('GET', `day?date=${date}`, { token })).body;
      assert.deepEqual(savedDay(saved, date), { ...live, showUps: [] }, date);
      for (const { run } of live.runs) {
        const detail = (await call<RunDetail>('GET', `run?date=${date}&run=${run}`, { token })).body;
        for (const segment of detail.book?.segments ?? []) delete segment.places;
        assert.deepEqual(savedRun(saved, date, run), detail, `${date} ${run}`);
      }
    }
    assert.equal(savedDay(saved, '2020-02-01'), null);
    assert.equal(savedRun(saved, at(1), 12), null);
  } finally {
    await db.query(`DELETE FROM source_file WHERE kind = 'markup' AND effective_date = $1`, [at(3)]);
  }
});

test('the analysis has every shake-up with a runbook, in its newest version', options, async () => {
  const { token } = (await logIn('Sample Bo', 2)).body;
  const read = async () => (await call<Analysis>('GET', 'analysis', { token })).body.signups;
  const only = await read();
  assert.deepEqual(only.map((s) => [s.start, s.end, s.runs.length]), [['2020-01-05', '2099-01-03', 3]], 'a seniority list alone has no runs');
  assert.deepEqual(only[0]!.runs.filter((r) => r.cost === null).length, 1);

  const block = (no: string, kind: 'trip' | 'deadhead' | 'car' | 'ride', leave: number, arrive: number) => ({ kind, block: no, route: null, trip: null, places: ['D1'], leave, arrive });
  const book = (runDays: RunDay[]) => ({ kind: 'runbook' as const, bookCode: 'NEXT', effectiveDate: '2098-01-05', printed: null, issues: [], holidays: [], places: [], rosters: [], runDays });
  try {
    await loadExtracted(db, book([run(7, 'weekday')]), '4'.repeat(64), { confirm: true });
    await loadExtracted(db, book([run(9, 'weekday', { weekdays: [1, 2, 3, 4], segments: [
      block('1', 'trip', 300, 400), block('1', 'deadhead', 400, 410), block('9', 'car', 410, 420), block('2', 'trip', 480, 500), block('3', 'ride', 505, 520)] })]), '5'.repeat(64), { confirm: true });
    const both = await read();
    assert.deepEqual(both.map((s) => [s.start, s.end]), [['2020-01-05', '2098-01-04'], ['2098-01-05', '2099-01-03']]);
    assert.deepEqual(both[1]!.runs, [{ dayType: 'weekday', days: 4, cost: '40.50', breakMin: 60, driveMin: 130 }]);
  } finally {
    await db.query(`DELETE FROM source_file WHERE sha256 IN (repeat('4', 64), repeat('5', 64))`);
  }
});

test('a hold-down list fills the personal calendar once the name is matched', options, async () => {
  const token = await coordinator();
  const entry = { nightBoard: false, position: 1, until: null, untilFurtherNotice: true, otherDivision: null };
  const sent = await call('POST', 'upload', { token, body: { sha256: 'd'.repeat(64), data: { kind: 'board', listDate: '2027-02-01', entries: [
    { ...entry, division: 1, name: 'Sample, Bo Quincy', daysOff: null, status: 'other_division', otherDivision: 2, holdDownRun: null },
    { ...entry, division: 2, name: 'Sample, Bo Quincy', daysOff: 'WT', status: 'hold_down', holdDownRun: 8 },
  ] } } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));

  const driver = (await logIn('Sample Bo', 2)).body.token as string;
  const plan = async () => (await call<Plan>('GET', 'plan?from=2027-01-31&to=2027-02-05', { token: driver })).body;
  const early = await plan();
  assert.equal(early.nameConfirmed, false);
  assert.deepEqual(early.days.map((d) => d.kind), ['unknown', 'show_up', 'unknown', 'unknown', 'unknown', 'unknown']);

  const names = (await call('GET', 'names', { token })).body;
  const waiting = names.waiting.find((n: { printed: string }) => n.printed === 'Sample, Bo Quincy');
  assert.equal(names.drivers.find((d: { id: string }) => d.id === waiting.suggestedId).name, 'Sample Bo');
  for (const n of names.waiting) assert.equal((await call('POST', 'names', { token, body: { key: n.key, printed: n.printed, driverId: waiting.suggestedId } })).status, 200);

  const late = await plan();
  assert.equal(late.nameConfirmed, true);
  assert.deepEqual(late.days.map((d) => [d.kind, d.run]), [['unknown', null], ['show_up', null], ['run', 8], ['off', null], ['off', null], ['run', 8]]);
  assert.equal((await call('GET', 'plan?from=2027-01-01&to=2028-02-05', { token: driver })).status, 400);
});

test('a last day entered by the coordinator ends a sign-up early', options, async () => {
  const token = await coordinator();
  const at = async (date: string) => (await call<Day>('GET', `day?date=${date}`, { token })).body;
  const end = (start: string, last: string | null) => call('POST', 'signup-end', { token, body: { start, end: last } });
  assert.deepEqual((await at('2027-02-02')).signup, { start: '2020-01-05', end: '2099-01-03' }, 'the next one decides');
  assert.equal((await at('2099-01-05')).runs.length, 0, 'the old book does not run on when only the new seniority list is here');

  assert.equal((await end('2020-01-05', '2027-02-02')).status, 200);
  assert.deepEqual((await call('GET', 'status', { token })).body.signups, [{ start: '2099-01-04', end: null, entered: false }, { start: '2020-01-05', end: '2027-02-02', entered: true }]);
  assert.equal((await at('2027-02-02')).runs.length, 3);
  assert.deepEqual([(await at('2027-02-03')).signup, (await at('2027-02-03')).runs], [null, []]);
  const late = await call('POST', 'upload', { token, body: { sha256: 'e'.repeat(64), data: { kind: 'markup', serviceDate: '2027-02-03', showUps: [], openRuns: [] } } });
  assert.equal(late.status, 422);
  assert.match(late.body.error, /No shake-up covers 2027-02-03/);
  assert.equal((await end('2020-01-05', '2027-01-31')).status, 200);
  const cut = await at('2027-02-01');
  assert.deepEqual([cut.markupConfirmedAt, cut.runs, cut.showUps], [null, [], []], 'a mark-up does not count outside a shake-up');
  assert.deepEqual((await call('GET', 'status', { token })).body.files.filter((f: { kind: string }) => f.kind === 'markup').map((f: { signup: string | null }) => f.signup), [null]);
  assert.equal((await logIn('Sample Bo', 2)).status, 200, 'drivers can still log in between two sign-ups');

  assert.equal((await end('2020-01-05', null)).status, 200);
  assert.equal((await at('2027-02-03')).runs.length, 3);
  assert.equal((await end('2020-01-05', '2020-01-04')).status, 400);
  assert.equal((await end('2020-01-12', '2020-02-04')).status, 404);
});

test('a file from any driver counts at once, and the same file again changes nothing', options, async () => {
  const token = await coordinator();
  const bo = (await logIn('Sample Bo', 2)).body.token as string;
  const ann = (await logIn('Ann Example', 1)).body.token as string;
  const date = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const markup = (more: object = {}) => ({ kind: 'markup', serviceDate: date, issues: [{ severity: 'review', where: 'page 1', message: 'Unclear value' }],
    showUps: [{ division: 1, section: 1, name: 'Sample Bo', status: 'show_up', code: 'D1WP1', start: 315, end: 1055 }], openRuns: [{ run: 900, fromDivision: 2, toDivision: 2, start: 600, end: 900 }], ...more });
  const send = async (who: string, sha: string, data: unknown) => (await call('POST', 'upload', { token: who, body: { sha256: sha.repeat(64), data } })).body.result;
  const day = async () => (await call<Day>('GET', `day?date=${date}`, { token: bo })).body;
  const status = async (who: string) => (await call<Status>('GET', 'status', { token: who })).body;
  const openRuns = async () => (await day()).runs.filter((r) => r.open).map((r) => r.run);
  try {
    // At the same moment, and the second scan of the same paper is another PDF.
    assert.deepEqual((await Promise.all([send(bo, '6', markup()), send(ann, '7', markup())])).sort(), ['known', 'live']);
    assert.equal((await db.query('SELECT FROM source_file WHERE effective_date = $1', [date])).rowCount, 1);
    assert.equal((await day()).markupUnchecked, 2, 'the unclear value, and the open run that is not in the book');

    const mine = (await status(bo)).files.find((f) => f.day === date)!;
    assert.deepEqual([mine.checked, 'by' in mine, (await status(bo)).waiting], [false, false, []], 'only the coordinator sees who sent a file');
    const theirs = (await status(token)).files.find((f) => f.day === date)!;
    assert.match(theirs.by!, /Sample Bo|Example Ann Marie/);

    // The coordinator corrects it. Neither the same file nor another reading of it brings the mistake back.
    const opened = (await call('GET', `file?id=${theirs.id}`, { token })).body;
    assert.deepEqual([opened.data.openRuns, opened.data.showUps[0].name], [markup().openRuns, 'Sample Bo']);
    const fixed = { ...opened.data, issues: [], openRuns: [{ ...opened.data.openRuns[0], run: 901 }] };
    assert.equal((await call('POST', 'upload', { token, body: { sha256: opened.sha256, data: fixed } })).body.result, 'live');
    assert.deepEqual([await openRuns(), (await day()).markupUnchecked], [[901], null]);
    assert.equal(await send(ann, '6', markup()), 'known');
    assert.equal(await send(ann, '8', markup({ openRuns: [] })), 'waiting');
    assert.deepEqual(await openRuns(), [901]);

    // The coordinator can take the other version, or take a version away again.
    const { waiting } = await status(token);
    assert.deepEqual(waiting.map((f) => [f.day, f.by]), [[date, 'Example Ann Marie']]);
    const decide = (id: string, action: string) => call('POST', 'file', { token, body: { id, action } });
    assert.equal((await decide(waiting[0]!.id, 'approve')).status, 200);
    assert.deepEqual([await openRuns(), (await status(token)).waiting], [[], []]);
    await decide(waiting[0]!.id, 'remove');
    assert.deepEqual(await openRuns(), [901], 'the version before counts again');
    assert.equal(await send(bo, '9', markup({ openRuns: [] })), 'known', 'a removed file does not come back');
    assert.deepEqual(await openRuns(), [901]);
  } finally {
    await db.query('DELETE FROM source_file WHERE effective_date = $1', [date]);
  }
});

test('a wrong date can be corrected, and then nothing stays on the wrong day', options, async () => {
  const token = await coordinator();
  const bo = (await logIn('Sample Bo', 2)).body.token as string;
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const markup = (serviceDate: string) => ({ kind: 'markup', serviceDate, showUps: [], openRuns: [{ run: 900, fromDivision: 2, toDivision: 2, start: 600, end: 900 }] });
  try {
    await call('POST', 'upload', { token: bo, body: { sha256: '6'.repeat(64), data: markup(at(4)) } });
    const { id } = (await call<Status>('GET', 'status', { token })).body.files.find((f) => f.day === at(4))!;
    const { sha256 } = (await call('GET', `file?id=${id}`, { token })).body;
    await call('POST', 'upload', { token, body: { sha256, data: markup(at(5)) } });
    const seen = async (date: string) => (await call<Day>('GET', `day?date=${date}`, { token: bo })).body.markupConfirmedAt !== null;
    assert.deepEqual([await seen(at(4)), await seen(at(5))], [false, true]);
  } finally {
    await db.query('DELETE FROM source_file WHERE effective_date IN ($1, $2)', [at(4), at(5)]);
  }
});

test('a file that is already here is found by its fingerprint, and stays as it is', options, async () => {
  const token = await coordinator();
  const bo = (await logIn('Sample Bo', 2)).body.token as string;
  const [text, scan, sent] = ['6'.repeat(64), '7'.repeat(64), '8'.repeat(64)];
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const markup = (serviceDate: string, run = 900) => ({ kind: 'markup', serviceDate, showUps: [], openRuns: [{ run, fromDivision: 2, toDivision: 2, start: 600, end: 900 }] });
  const book = { kind: 'runbook', bookCode: 'NEW', effectiveDate: '2020-03-01', printed: null, issues: [], holidays: [], places: [{ code: 'Aaa', name: 'A Street' }],
    rosters: [{ roster: 7, division: 1, groupRelief: false, week: [null, 7, 7, 7, 7, 7, null], holidays: [] }], runDays: [run(7, 'weekday', { end: 400, spread: 100, driving: 100 })] };
  const send = async (who: string, sha256: string, data: unknown) => (await call('POST', 'upload', { token: who, body: { sha256, data } })).body;
  const known = async (who: string, sha256: string) => (await call<Known>('GET', `known?sha256=${sha256}`, { token: who })).body.file;
  const rows = async () => (await db.query('SELECT id, confirmed_at, checked FROM source_file ORDER BY id')).rows;
  try {
    assert.equal(await known(bo, text), null);
    await send(token, text, book);
    await send(token, scan, markup(at(3)));
    await send(bo, sent, markup(at(4)));
    const before = await rows();
    for (const who of [token, bo]) {
      assert.deepEqual([(await known(who, text))?.kind, (await known(who, scan))?.day, (await known(who, sent))?.checked], ['runbook', at(3), false]);
      assert.equal((await send(who, text, book)).result, 'known');
      assert.equal((await send(who, scan, markup(at(3)))).result, 'known');
    }
    assert.equal((await send(bo, sent, markup(at(4)))).result, 'known');
    assert.deepEqual(await rows(), before, 'no new version, and the checked time stays');

    // Scans from before drivers could upload have no made_from.
    await db.query('UPDATE source_file SET made_from = NULL WHERE made_from = $1', [scan]);
    assert.equal((await send(bo, scan, markup(at(3)))).result, 'known');
    assert.deepEqual(await rows(), before);

    // The PDF is still known after the coordinator corrected what was read from it.
    const { id } = (await call<Status>('GET', 'status', { token })).body.files.find((f) => f.day === at(4))!;
    await send(token, (await call('GET', `file?id=${id}`, { token })).body.sha256, markup(at(4), 901));
    assert.deepEqual([(await known(bo, sent))?.checked, (await known(token, sent))?.checked], [true, true]);

    // The coordinator can bring back what was removed. A driver whose browser claimed a wrong fingerprint does not block the real file.
    const book2 = (await db.query('SELECT id FROM source_file WHERE sha256 = $1', [text])).rows[0].id;
    await call('POST', 'file', { token, body: { id: book2, action: 'remove' } });
    assert.equal(await known(token, text), null);
    assert.equal((await send(bo, text, book)).result, 'known');
    assert.equal((await send(token, text, book)).result, 'live');
    await db.query('UPDATE source_file SET confirmed_at = NULL, checked = true WHERE made_from = $1', [sent]);
    assert.equal(await known(bo, sent), null);
    assert.equal((await call('GET', 'known?sha256=x', { token })).status, 400);
  } finally {
    await db.query('DELETE FROM source_file WHERE effective_date IN ($1, $2, $3)', ['2020-03-01', at(3), at(4)]);
  }
});

test('what a driver sends is checked as strictly as a file', options, async () => {
  const token = await coordinator();
  const bo = (await logIn('Sample Bo', 2)).body.token as string;
  const send = (data: unknown, who = bo, sha = '6') => call('POST', 'upload', { token: who, body: { sha256: sha.repeat(64), data } });
  const markup = { kind: 'markup', serviceDate: '2020-02-03', showUps: [], openRuns: [] };
  const list = (effectiveDate: string, names: string[], more: object = {}) => ({ kind: 'seniority', effectiveDate, revisedDate: null, issues: [],
    entries: names.map((name, i) => ({ seniority: i + 1, name, seniorityDate: '1998-01-02', bid: 1001 + i, daysOff: null, ...more })) });
  const book = { kind: 'runbook', bookCode: 'NEW', effectiveDate: '2020-03-01', printed: null, issues: [], holidays: [], places: [{ code: 'Aaa', name: 'A Street' }],
    rosters: [{ roster: 7, division: 1, groupRelief: false, week: [null, 7, 7, 7, 7, 7, null], holidays: [] }], runDays: [run(7, 'weekday', { end: 400, spread: 100, driving: 100 })] };
  const refused = async (data: unknown, message: RegExp, status = 422) => {
    const answer = await send(data);
    assert.equal(answer.status, status, JSON.stringify(answer.body));
    assert.match(answer.body.error, message);
  };
  assert.equal((await call('POST', 'upload', { token: bo, body: { data: markup } })).status, 400);
  await refused('hello', /none of the four files/, 400);
  await refused({ ...markup, serviceDate: '2098-02-03' }, /too far ahead/);
  await refused({ ...markup, issues: [{ severity: 'error', where: 'page 1', message: 'Date not found' }] }, /Date not found/);
  await refused(list('2020-03-01', ['Outsider Oz', 'Outsider Uz']), /very different/);
  await refused(list('2020-03-01', ['Sample Bo']), /very different/);
  await refused(list('2020-03-02', ['Example Ann Marie', 'Sample Bo']), /starts on a Sunday/);
  await refused(list('2020-03-01', ['Example Ann Marie', 'Sample Bo'], { bid: 7 }), /Bid by two drivers/);
  await refused({ ...book, runDays: [{ ...book.runDays[0], spread: 90 }] }, /Spread is 1h30/);
  await refused({ ...book, runDays: [{ ...book.runDays[0], payRates: ['1', '2', '3', '4'] }] }, /Runs, line 1: not understood/);
  await refused({ ...book, runDays: [book.runDays[0], book.runDays[0]] }, /listed twice/);
  await refused({ ...book, rosters: [{ ...book.rosters[0], week: [null, 8, 7, 7, 7, 7, null] }] }, /which the book does not list/);
  try {
    assert.equal((await send(book)).body.result, 'live');
    assert.equal((await send(list('2020-03-01', ['Example Ann Marie', 'Sample Bo']), bo, '5')).body.result, 'live');
    assert.equal((await send(book)).body.result, 'known');
    assert.equal((await send(book, token)).body.result, 'live', 'the coordinator confirms the file of a driver by sending it too');
    // One driver cannot fill the database.
    await db.query(`INSERT INTO source_file (kind, sha256, effective_date, checked, uploaded_by) SELECT 'board', lpad(n::text, 64, '0'), '2020-02-03', false, uploaded_by
      FROM source_file, generate_series(1, 15) n WHERE kind = 'seniority' AND effective_date = '2020-03-01'`);
    assert.equal((await send(markup, bo, '7')).status, 429);
  } finally {
    await db.query(`DELETE FROM source_file WHERE effective_date IN ('2020-02-03', '2020-03-01')`);
  }
});
