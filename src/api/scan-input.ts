import type { Board, BoardEntry, Markup, OpenRun, ShowUp } from '../import/types.ts';
import { parseDaysOff } from '../import/values.ts';
import { ApiError, isIsoDate } from './http.ts';

/**
 * Checks what the coordinator sends back after correcting a scan. Everything is copied field by field, so nothing
 * else can get into the database, and every problem is reported at once.
 */
export function checkScan(value: unknown): Markup | Board {
  const problems: string[] = [];
  const data = record(value);
  let result: Markup | Board;
  if (data?.kind === 'markup') result = markup(data, problems);
  else if (data?.kind === 'board') result = board(data, problems);
  else throw new ApiError(400, 'This is neither a mark-up nor a hold-down list.');
  if (problems.length) throw new ApiError(422, problems.slice(0, 20).join('\n'));
  return result;
}

const record = (value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const rows = (value: unknown, limit: number) => (Array.isArray(value) && value.length <= limit ? value.map((r) => record(r) ?? {}) : null);
const integer = (value: unknown, low: number, high: number) => (Number.isInteger(value) && (value as number) >= low && (value as number) <= high ? (value as number) : null);
/** Minutes after midnight, up to noon of the next day. */
const time = (value: unknown) => integer(value, 0, 2160);
const division = (value: unknown) => integer(value, 1, 4);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]) => (allowed.includes(value as T) ? (value as T) : null);
const personName = (value: unknown) => (typeof value === 'string' && value.trim().length >= 2 && value.length <= 80 ? value.trim() : null);

function markup(data: Record<string, unknown>, problems: string[]): Markup {
  if (!isIsoDate(data.serviceDate)) problems.push('The date of the mark-up is missing.');
  const showUps = (rows(data.showUps, 400) ?? (problems.push('The rotation list is missing.'), [])).map((r, i): ShowUp => {
    const where = `Rotation list, line ${i + 1}`;
    const status = oneOf(r.status, ['show_up', 'off', 'unavailable', 'blank'] as const);
    const start = time(r.start);
    const end = time(r.end);
    const name = personName(r.name);
    const div = division(r.division);
    if (!name) problems.push(`${where}: the name is missing.`);
    if (!status || !div) problems.push(`${where}: not understood.`);
    if (status === 'show_up' && (start === null || end === null || end <= start)) problems.push(`${where}: the show-up needs a start and a later end.`);
    const shows = status === 'show_up';
    return {
      division: div ?? 1, position: i + 1, section: integer(r.section, 1, 20) ?? 1, name: name ?? '', status: status ?? 'blank',
      code: shows && typeof r.code === 'string' && /^[A-Z0-9]{1,10}$/.test(r.code) ? r.code : null, start: shows ? start : null, end: shows ? end : null,
    };
  });
  // Positions start again in each division.
  const next = new Map<number, number>();
  for (const s of showUps) next.set(s.division, (s.position = (next.get(s.division) ?? 0) + 1));

  const seen = new Set<number>();
  const openRuns = (rows(data.openRuns, 300) ?? (problems.push('The list of open runs is missing.'), [])).map((r, i): OpenRun => {
    const run = integer(r.run, 1, 99999);
    const where = `Open run ${run ?? `on line ${i + 1}`}`;
    const [from, to, start, end] = [division(r.fromDivision), division(r.toDivision), time(r.start), time(r.end)];
    if (!run) problems.push(`${where}: the run number is missing.`);
    else if (seen.has(run)) problems.push(`${where}: listed twice.`);
    else seen.add(run);
    if (!from || !to) problems.push(`${where}: the division is missing.`);
    if (start === null || end === null || end <= start) problems.push(`${where}: needs a start and a later end.`);
    return { run: run ?? 0, fromDivision: from ?? 1, toDivision: to ?? 1, start: start ?? 0, end: end ?? 0 };
  });
  return { kind: 'markup', serviceDate: String(data.serviceDate), showUps, openRuns, issues: [] };
}

function board(data: Record<string, unknown>, problems: string[]): Board {
  if (!isIsoDate(data.listDate)) problems.push('The date of the list is missing.');
  const seen = new Set<string>();
  const entries = (rows(data.entries, 400) ?? (problems.push('The rows are missing.'), [])).map((r, i): BoardEntry => {
    const div = division(r.division);
    const nightBoard = r.nightBoard === true;
    const position = integer(r.position, 1, 999);
    const name = personName(r.name);
    const where = `Division ${div ?? '?'}${nightBoard ? ' nights' : ''}, ${name ?? `line ${i + 1}`}`;
    const status = oneOf(r.status, ['available', 'hold_down', 'nights', 'other_division', 'unavailable'] as const);
    const daysOff = r.daysOff === null || r.daysOff === '' ? null : typeof r.daysOff === 'string' && parseDaysOff(r.daysOff) ? r.daysOff : undefined;
    const holdDownRun = status === 'hold_down' ? integer(r.holdDownRun, 1, 99999) : null;
    const otherDivision = status === 'other_division' ? division(r.otherDivision) : null;
    const dated = status === 'hold_down' || status === 'unavailable';
    const until = dated && isIsoDate(r.until) ? r.until : null;
    if (!div || !status || !name) problems.push(`${where}: not understood.`);
    if (!position) problems.push(`${where}: the number is missing.`);
    else if (seen.has(`${div}/${nightBoard}/${position}`)) problems.push(`${where}: number ${position} is used twice.`);
    seen.add(`${div}/${nightBoard}/${position}`);
    if (daysOff === undefined) problems.push(`${where}: days off must be a code such as SS or MT.`);
    if (status === 'hold_down' && holdDownRun === null) problems.push(`${where}: the run of the hold-down is missing.`);
    if (status === 'other_division' && otherDivision === null) problems.push(`${where}: the other division is missing.`);
    return {
      division: div ?? 1, nightBoard, position: position ?? 0, name: name ?? '', daysOff: daysOff ?? null, status: status ?? 'available',
      holdDownRun, otherDivision, until, untilFurtherNotice: dated && until === null && r.untilFurtherNotice === true,
    };
  });
  return { kind: 'board', listDate: String(data.listDate), entries, issues: [] };
}
