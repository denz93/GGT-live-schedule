import { checkRunbook } from '../import/runbook-checks.ts';
import { bidDivision, bidGroup, checkOrder } from '../import/seniority.ts';
import type { Board, BoardEntry, Extracted, Issue, Markup, OpenRun, Runbook, RunDay, Segment, SeniorityEntry, SeniorityList, ShowUp } from '../import/types.ts';
import { divisionOf, nameKey, notSunday, parseDaysOff, weekdayOf } from '../import/values.ts';
import { ApiError, isIsoDate } from './http.ts';

/**
 * Checks what a browser has read from a file. The file itself never comes here, and anybody with a login can send
 * anything, so everything is copied field by field and the checks of the reader are made again. Every problem is
 * reported at once.
 */
export function checkFile(value: unknown): Extracted {
  const problems: string[] = [];
  const data = record(value);
  let result: Extracted;
  if (data?.kind === 'markup') result = markup(data, problems);
  else if (data?.kind === 'board') result = board(data, problems);
  else if (data?.kind === 'runbook') result = runbook(data, problems);
  else if (data?.kind === 'seniority') result = seniority(data, problems);
  else throw new ApiError(400, 'This is none of the four files. Reload the page and try again.');
  // What the reader was unsure about, and what the checks here found. For most files both say the same.
  const issues = new Map<string, Issue>();
  for (const { severity, where, message } of [...(rows(data.issues, 500) ?? []) as unknown as Issue[], ...result.issues]) {
    const issue: Issue = { severity: severity === 'error' ? 'error' : 'review', where: String(where).slice(0, 80), message: String(message).slice(0, 2000) };
    issues.set(`${issue.where}: ${issue.message}`, issue);
  }
  result.issues = [...issues.values()];
  for (const i of result.issues) if (i.severity === 'error') problems.push(`${i.where}: ${i.message}`);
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

const text = (value: unknown, longest: number) => (typeof value === 'string' && value.trim() && value.length <= longest ? value : null);
/** Null where the file has nothing, undefined for something that cannot be. */
const optional = <T>(value: unknown, read: (value: unknown) => T | null) => (value === null || value === undefined ? null : read(value) ?? undefined);
const minutes = (value: unknown) => integer(value, 0, 2880);
const runNumber = (value: unknown) => integer(value, 1, 99999);
const isoDate = (value: unknown) => (isIsoDate(value) ? value : null);

function startDate(value: unknown, issues: Issue[], problems: string[]): string {
  if (!isIsoDate(value)) problems.push('The effective date is missing.');
  else if (weekdayOf(value) !== 0) issues.push(notSunday(value));
  return String(value);
}

function seniority(data: Record<string, unknown>, problems: string[]): SeniorityList {
  const issues: Issue[] = [];
  const effectiveDate = startDate(data.effectiveDate, issues, problems);
  const names = new Set<string>();
  const entries = (rows(data.entries, 1000) ?? []).map((r, i): SeniorityEntry => {
    const [number, name, date, bid] = [integer(r.seniority, 1, 9999), personName(r.name), isIsoDateOfAnyYear(r.seniorityDate), integer(r.bid, 1, 9999)];
    const daysOff = optional(r.daysOff, (code) => (typeof code === 'string' && parseDaysOff(code) ? code : null));
    if (!number || !name || !date || !bid || daysOff === undefined) problems.push(`Seniority list, line ${i + 1}: not understood.`);
    // Two drivers with one name need a person to tell them apart.
    if (name && names.has(nameKey(name))) problems.push(`Two drivers on the list are named ${name}.`);
    if (name) names.add(nameKey(name));
    return { seniority: number ?? 0, name: name ?? '', seniorityDate: date ?? '', bid: bid ?? 0, daysOff: daysOff ?? null, division: bidDivision(bid ?? 0), group: bidGroup(bid ?? 0) };
  });
  checkOrder(entries, (where, message) => issues.push({ severity: 'error', where, message }));
  return { kind: 'seniority', effectiveDate, revisedDate: isoDate(data.revisedDate), entries, issues };
}

/** Some drivers began before 2000, which `isIsoDate` refuses. */
function isIsoDateOfAnyYear(value: unknown): string | null {
  if (typeof value !== 'string' || !/^(19|20)\d\d-\d\d-\d\d$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

const SEGMENTS = ['report', 'sign_on', 'turn_in', 'trip', 'deadhead', 'car', 'ride', 'das'] as const;

function runbook(data: Record<string, unknown>, problems: string[]): Runbook {
  const issues: Issue[] = [];
  /** Reads a list. A line that cannot be right is a problem, and so is one that is there twice. */
  const list = <T>(value: unknown, limit: number, what: string, key: (row: T) => unknown, read: (row: Record<string, unknown>) => T | null): T[] => {
    const seen = new Set<unknown>();
    const found = rows(value, limit);
    if (!found) problems.push(`${what}: missing.`);
    return (found ?? []).flatMap((r, i) => {
      const row = read(r);
      if (!row || seen.has(key(row))) {
        problems.push(`${what}, line ${i + 1}: ${row ? 'listed twice' : 'not understood'}.`);
        return [];
      }
      seen.add(key(row));
      return [row];
    });
  };

  const runDays = list<RunDay>(data.runDays, 1000, 'Runs', (r) => `${r.run}/${r.dayType}`, (r) => {
    const segments = (rows(r.segments, 100) ?? []).map((s): Segment | null => {
      const [kind, block, route, trip, leave, arrive] = [oneOf(s.kind, SEGMENTS), optional(s.block, (v) => text(v, 20)), optional(s.route, (v) => text(v, 20)), optional(s.trip, (v) => text(v, 20)), minutes(s.leave), minutes(s.arrive)];
      const places = Array.isArray(s.places) && s.places.length <= 60 ? s.places.map((p) => text(p, 40)) : [null];
      if (!kind || block === undefined || route === undefined || trip === undefined || leave === null || arrive === null || places.includes(null)) return null;
      return { kind, block, route, trip, places: places as string[], leave, arrive };
    });
    const [run, dayType, startPlace, endPlace] = [runNumber(r.run), oneOf(r.dayType, ['weekday', 'saturday', 'sunday'] as const), text(r.startPlace, 40), text(r.endPlace, 40)];
    const [start, end, onDuty, spread, driving, paid] = [r.start, r.end, r.onDuty, r.spread, r.driving, r.paid].map(minutes);
    const spreadExtra = optional(r.spreadExtra, minutes);
    const weekdays = Array.isArray(r.weekdays) && r.weekdays.length <= 7 ? r.weekdays.map((d) => integer(d, 0, 6)) : [];
    const payRates = optional(r.payRates, (v) => (Array.isArray(v) && v.length === 4 && v.every((p) => typeof p === 'string' && /^\d{1,5}\.\d\d$/.test(p)) ? (v as RunDay['payRates']) : null));
    const operatedByExtraBoard = r.operatedByExtraBoard === true;
    if (!run || !dayType || !startPlace || !endPlace || !segments.length || segments.includes(null) || !weekdays.length || weekdays.includes(null) || new Set(weekdays).size < weekdays.length) return null;
    if (start == null || end == null || end <= start || onDuty == null || spread == null || driving == null || paid == null || spreadExtra === undefined) return null;
    if (payRates === undefined || (payRates === null) !== operatedByExtraBoard || start !== segments[0]!.leave || end !== segments.at(-1)!.arrive) return null;
    return {
      run, dayType, weekdays: weekdays as number[], operatedByExtraBoard, start, end, startPlace, endPlace, startDivision: divisionOf(startPlace), endDivision: divisionOf(endPlace),
      onDuty, spread, spreadExtra, driving, paid, payRates, segments: segments as Segment[],
    };
  });
  const holidays = list<Runbook['holidays'][number]>(data.holidays, 100, 'Holidays', (h) => h.date, (h) => {
    const [date, name, service] = [isoDate(h.date), text(h.name, 80), oneOf(h.service, ['sunday', 'weekday', 'blended'] as const)];
    return date && name && service ? { date, name, service } : null;
  });
  const places = list<Runbook['places'][number]>(data.places, 1000, 'Places', (p) => p.code, (p) => {
    const [code, name] = [text(p.code, 40), text(p.name, 200)];
    return code && name ? { code, name } : null;
  });
  const rosters = list<Runbook['rosters'][number]>(data.rosters, 1000, 'Rosters', (r) => r.roster, (r) => {
    const roster = runNumber(r.roster);
    const week = Array.isArray(r.week) && r.week.length === 7 ? r.week.map((run) => optional(run, runNumber)) : [undefined];
    const off = (rows(r.holidays, 60) ?? []).map((h) => ({ date: isoDate(h.date), run: optional(h.run, runNumber) }));
    if (!roster || week.includes(undefined) || off.some((h) => !h.date || h.run === undefined) || new Set(off.map((h) => h.date)).size < off.length) return null;
    return { roster, division: bidDivision(roster), groupRelief: r.groupRelief === true, week: week as (number | null)[], holidays: off as { date: string; run: number | null }[] };
  });
  const book: Runbook = { kind: 'runbook', bookCode: text(data.bookCode, 20) ?? '', effectiveDate: startDate(data.effectiveDate, issues, problems), printed: isoDate(data.printed), holidays, places, rosters, runDays, issues };
  if (!book.bookCode) problems.push('The code of the book is missing.');
  // The words for the days off do not come along. The reader has compared them.
  checkRunbook(book, new Map());
  return book;
}
