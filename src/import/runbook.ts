import { groupLines, type TextItem, type TextLine } from './pdf-text.ts';
import type { DayType, Holiday, Issue, Roster, RunDay, Runbook, Segment, SegmentKind } from './types.ts';
import { bidDivision } from './seniority.ts';
import { divisionOf, notSunday, parseDate, parseDuration, parseMoney, parseTime, weekdayOf } from './values.ts';

/** Left edges of the columns in the HASTUS "Run Book report", in points. */
const COL = { block: 30, route: 66, type: 100, trip: 131, between: 172, leave: 415, arrive: 460, time: 508, spread: 553, pay: 600 };

const KINDS: Record<string, SegmentKind> = { Rpt: 'report', Sot: 'sign_on', Tin: 'turn_in' };

const fmt = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;

export function isRunbook(pages: TextLine[][]): boolean {
  return pages.some((p) => p.some((l) => l.text.includes('Run Book report')));
}

export function parseRunbook(pages: TextLine[][]): Runbook {
  const issues: Issue[] = [];
  const runPages = pages.filter((p) => p.some((l) => l.text.includes('Run Book report')));
  const dutyPages = pages.filter((p) => p.some((l) => l.text === 'DUTY BREAK DOWN'));
  const titlePages = pages.filter((p) => !runPages.includes(p) && !dutyPages.includes(p));

  const head = runPages[0]?.map((l) => l.text).join('\n') ?? '';
  const effectiveDate = parseDate(/Effective: (\S+)/.exec(head)?.[1] ?? '');
  // The R can start a hair outside the page, where pdf.js skips it. The September 2026 book does this.
  const bookCode = /oster set: (\S+)/.exec(head)?.[1];
  if (!effectiveDate || !bookCode) throw new Error('Could not read the effective date and book code from the runbook.');
  if (weekdayOf(effectiveDate) !== 0) issues.push(notSunday(effectiveDate));
  for (const page of runPages) {
    const text = page.map((l) => l.text).join('\n');
    if (parseDate(/Effective: (\S+)/.exec(text)?.[1] ?? '') !== effectiveDate) {
      issues.push({ severity: 'error', where: `page ${page[0]?.page}`, message: 'Effective date differs from the first page' });
    }
  }
  const printed = /HASTUS \S+ - \S+ (\d\d\/\d\d\/\d{4})/.exec(runPages[0]?.map((l) => l.text).join('\n') ?? '');

  const { runDays, driverOff } = parseRuns(runPages, issues);
  const rosters = parseRosters(dutyPages, issues);
  const book: Runbook = {
    kind: 'runbook',
    bookCode,
    effectiveDate,
    printed: printed ? parseDate(printed[1]!) : null,
    holidays: parseHolidays(titlePages, issues),
    places: parsePlaces(titlePages),
    rosters,
    runDays,
    issues,
  };
  checkPageNumbers(runPages, issues);
  checkRunbook(book, driverOff);
  return book;
}

/** The service level table, one line per holiday. */
export function parseHolidays(pages: TextLine[][], issues: Issue[]): Holiday[] {
  const holidays: Holiday[] = [];
  let found = false;
  for (const page of pages) {
    const top = page.findIndex((l) => l.text.includes('DATE HOLIDAY IS OBSERVED'));
    if (top < 0) continue;
    found = true;
    for (const line of page.slice(top + 1)) {
      const m = /^(.+?) (?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day, (\w+ \d{1,2}, \d{4}) ([ABC])\. /.exec(line.text);
      const date = m && parseDate(m[2]!);
      if (!m || !date) {
        issues.push({ severity: 'error', where: `page ${line.page}`, message: `Holiday line not understood: ${line.text}` });
        continue;
      }
      const service = m[3] === 'A' ? 'sunday' : m[3] === 'B' ? 'weekday' : 'blended';
      holidays.push({ date, name: m[1]!.replaceAll('’', "'"), service });
      if (service === 'blended') {
        issues.push({ severity: 'review', where: date, message: 'Blended service: the book lists special runs that this parser has never seen' });
      }
    }
  }
  if (!found) issues.push({ severity: 'error', where: 'title pages', message: 'Holiday table not found' });
  return holidays;
}

/** Place abbreviations, printed in one or two columns of code and name. */
export function parsePlaces(pages: TextLine[][]): { code: string; name: string }[] {
  const places = new Map<string, string>();
  for (const page of pages) {
    for (const line of page) {
      const relief = /^(R\d{1,2})- ?(.+)$/.exec(line.text);
      if (relief) places.set(relief[1]!, relief[2]!);
    }
    const top = page.findIndex((l) => l.text.includes('STANDARD ABBREVIATIONS USED'));
    if (top < 0) continue;
    // Codes and names are separate items. The wider tolerance keeps the raised "th" of "4th&Fol" on its line.
    for (const line of groupLines(page.slice(top + 1).flatMap((l) => l.items), 0, 6)) {
      const cells = joinNear(line.items);
      for (let i = 0; i + 1 < cells.length; i += 2) {
        const code = cells[i]!.text;
        const name = cells[i + 1]!.text;
        if (!/\s/.test(code) && code.length <= 9 && !places.has(code)) places.set(code, cleanPlaceName(name));
      }
    }
  }
  return [...places].map(([code, name]) => ({ code, name }));
}

/** Drops notes about time points, some of which continue on lines that are not read. */
function cleanPlaceName(name: string): string {
  const short = name.replace(/\. Time point is at$/, '').replace(/(\w)&/g, '$1 &');
  return short.includes('(') && !short.includes(')') ? short.slice(0, short.indexOf('(')).trim() : short;
}

/** Joins items that touch each other, as with the raised "th" in "4th & Folsom". */
function joinNear(items: TextItem[], gap = 4.5): TextItem[] {
  const out: TextItem[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (last && item.x - (last.x + last.width) < gap) {
      last.text += (item.x - (last.x + last.width) > 1.5 ? ' ' : '') + item.text;
      last.width = item.x + item.width - last.x;
    } else out.push({ ...item });
  }
  return out;
}

/** "Duty Break Down": which run each roster works on each day. */
export function parseRosters(pages: TextLine[][], issues: Issue[]): Roster[] {
  const rosters: Roster[] = [];
  for (const page of pages) {
    const header = page.find((l) => l.text.startsWith('Duty Sun Mon'));
    if (!header) {
      issues.push({ severity: 'error', where: `page ${page[0]?.page}`, message: 'Duty break down has no header' });
      continue;
    }
    const holidayDates = page
      .filter((l) => l.y < header.y + 20)
      .flatMap((l) => l.items.map((i) => parseDate(i.text)))
      .filter((d, i): d is string => d !== null && i > 0);
    const dates = holidayDates.filter((d) => !page.some((l) => l.text.startsWith('EFFECTIVE') && parseDate(l.text) === d));
    for (const line of page) {
      if (!/^\d{1,4} (?:\d|OFF)/.test(line.text)) continue;
      const cells = line.items.map((i) => i.text);
      const values = cells.slice(1, 8 + dates.length);
      if (cells.length !== 10 + dates.length || !values.every((v) => /^(\d{1,4}|OFF)$/.test(v))) {
        issues.push({ severity: 'error', where: `page ${line.page}`, message: `Duty line not understood: ${line.text}` });
        continue;
      }
      const runs = values.map((v) => (v === 'OFF' ? null : Number(v)));
      const roster = Number(cells[0]);
      rosters.push({
        roster,
        division: bidDivision(roster),
        groupRelief: roster >= 9900,
        week: runs.slice(0, 7),
        holidays: dates.map((date, i) => ({ date, run: runs[7 + i]! })),
      });
    }
  }
  return rosters;
}


function dayTypeOf(header: string): { dayType: DayType; weekdays: number[] } | null {
  const text = header.replace(/\s+/g, ' ');
  if (text === 'MONDAY THROUGH FRIDAY EXCEPT HOLIDAY') return { dayType: 'weekday', weekdays: [1, 2, 3, 4, 5] };
  if (text === 'SATURDAY EXCEPT HOLIDAY') return { dayType: 'saturday', weekdays: [6] };
  if (text === 'SUNDAY AND HOLIDAY') return { dayType: 'sunday', weekdays: [0] };
  const except = /^MONDAY THROUGH FRIDAY EXCEPT HOLIDAY EXCEPT ((?:(?:MON|TUES|WEDNES|THURS|FRI)DAY(?:,| and|$) ?)+)$/i.exec(text);
  if (!except) return null;
  const names = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
  return { dayType: 'weekday', weekdays: [1, 2, 3, 4, 5].filter((d) => !except[1]!.toUpperCase().includes(names[d - 1]!)) };
}

const inColumn = (items: TextItem[], from: number, to: number) => items.filter((i) => i.x >= from && i.x < to);

/**
 * Removes the typed remarks beside some trips, such as "DH @ 9:15am has 1 DHP": how many drivers ride along.
 * They sit beside a trip or slightly above it, and are not part of the run.
 */
function withoutNotes(line: TextLine): TextLine[] {
  const items = line.items.filter((i) => !/^DH @ \d{1,2}:\d{2}[ap]m has \d+ DHPs?$/.test(i.text));
  if (items.length === line.items.length) return [line];
  return items.length ? [{ ...line, items, text: items.map((i) => i.text).join(' ') }] : [];
}

function parseRuns(pages: TextLine[][], issues: Issue[]) {
  const runDays: RunDay[] = [];
  const driverOff = new Map<number, string>();
  let current: Draft | null = null;
  let lastRun = 0;

  for (const page of pages) {
    const top = page.findIndex((l) => l.text.startsWith('No No No No Between'));
    if (top < 0) {
      issues.push({ severity: 'error', where: `page ${page[0]?.page}`, message: 'Run table header not found' });
      continue;
    }
    for (const line of page.slice(top + 1).flatMap(withoutNotes)) {
      if (line.text.startsWith('HASTUS')) continue;
      const where = `page ${line.page}`;
      const bad = (message: string) => issues.push({ severity: 'error', where, message: `${message}: ${line.text}` });

      const off = /^DRIVER OFF (.+)$/.exec(line.text);
      if (off) {
        driverOff.set(lastRun, off[1]!);
        continue;
      }

      const first = line.items[0]!;
      if (first.x < COL.block) {
        if (current) issues.push({ severity: 'error', where, message: `Run ${current.run} has no totals line` });
        const heading = line.items[1]?.text ?? '';
        const day = dayTypeOf(heading);
        if (!/^\d{1,4}$/.test(first.text) || !day) {
          bad('Run heading not understood');
          current = null;
          continue;
        }
        lastRun = Number(first.text);
        current = { run: lastRun, ...day, onDuty: parseDuration(line.items.at(-1)!.text), spread: [], segments: [], block: null, issues };
        continue;
      }

      if (!current) {
        bad('Line outside any run');
        continue;
      }

      const leave = inColumn(line.items, COL.leave, COL.arrive)[0];
      if (!leave) {
        // A wrapped place list, or the totals line that ends the run.
        if (first.x >= COL.between && first.x < COL.leave && line.items.length === 1) {
          const segment = current.segments.at(-1);
          if (segment) segment.places.push(...splitPlaces(first.text));
          else bad('Continuation without a trip');
          continue;
        }
        const finished = finishRun(current, line);
        if (finished) runDays.push(finished);
        else bad(`Totals of run ${current.run} not understood`);
        current = null;
        continue;
      }
      if (!readSegment(current, line)) bad(`Trip of run ${current.run} not understood`);
    }
  }
  if (current) issues.push({ severity: 'error', where: 'last page', message: `Run ${current.run} has no totals line` });
  return { runDays, driverOff };
}

interface Draft {
  run: number;
  dayType: DayType;
  weekdays: number[];
  onDuty: number | null;
  spread: number[];
  segments: Segment[];
  block: string | null;
  issues: Issue[];
}

export function splitPlaces(text: string): string[] {
  return text.split('-').map((p) => p.trim()).filter(Boolean);
}

function readSegment(draft: Draft, line: TextLine): boolean {
  const cell = (from: number, to: number) => inColumn(line.items, from, to).map((i) => i.text).join(' ');
  const block = cell(COL.block, COL.route);
  const route = cell(COL.route, COL.type);
  const type = cell(COL.type, COL.trip);
  const trip = cell(COL.trip, COL.between);
  const between = cell(COL.between, COL.leave);
  const leave = parseTime(cell(COL.leave, COL.arrive));
  const arrive = parseTime(cell(COL.arrive, COL.time));
  const time = cell(COL.time, COL.spread);
  const spread = cell(COL.spread, COL.pay);
  if (leave === null || arrive === null || !between) return false;

  if (spread) {
    const value = parseDuration(spread);
    if (value === null) return false;
    draft.spread.push(value);
  }
  if (block) draft.block = block;

  let kind: SegmentKind;
  let places: string[];
  let routeOut: string | null = null;
  if (KINDS[type] && !route) {
    kind = KINDS[type]!;
    places = splitPlaces(between);
  } else if (route === 'DHP') {
    // For example "Rte132: R4(810a)-D1(858a)": riding route 132 as a passenger.
    const m = /^Rte(\w+): *(\S+?)\(\d+[apx]\)-(\S+?)\(\d+[apx]\)$/.exec(between);
    if (!m) return false;
    kind = 'ride';
    routeOut = m[1]!;
    places = [m[2]!, m[3]!];
  } else {
    if (type !== '' && type !== 'DH') return false;
    kind = route === 'DAS' ? 'das' : route === 'CAR' ? 'car' : type === 'DH' ? 'deadhead' : 'trip';
    if (kind === 'trip' && !trip) return false;
    routeOut = kind === 'trip' || kind === 'deadhead' ? route : null;
    if (!route) return false;
    places = splitPlaces(between);
  }
  if (time && parseDuration(time) !== arrive - leave) {
    draft.issues.push({ severity: 'error', where: `page ${line.page}`, message: `Run ${draft.run}: trip length does not match its times: ${line.text}` });
  }
  const working = kind !== 'report' && kind !== 'sign_on' && kind !== 'turn_in' && kind !== 'ride';
  // A deadhead's schedule number is the block's own number, so it must agree with the block carried down.
  if (kind === 'deadhead' && trip !== draft.block) {
    draft.issues.push({ severity: 'error', where: `page ${line.page}`, message: `Run ${draft.run}: deadhead ${trip} is not on block ${draft.block}` });
  }
  draft.segments.push({
    kind,
    block: working ? draft.block : null,
    route: routeOut,
    trip: kind === 'trip' ? trip : null,
    places,
    leave,
    arrive,
  });
  return true;
}

function finishRun(draft: Draft, line: TextLine): RunDay | null {
  const cells = line.items.map((i) => i.text);
  const driving = parseDuration(cells[0] ?? '');
  const paid = parseDuration(cells[1] ?? '');
  const byExtraBoard = cells[2] === 'OPERATED BY EXTRA BOARD';
  const pay = cells.slice(2).map(parseMoney);
  const first = draft.segments[0];
  const last = draft.segments.at(-1);
  if (driving === null || paid === null || !first || !last || draft.spread[0] === undefined) return null;
  if (!byExtraBoard && draft.onDuty === null) return null;
  if (!byExtraBoard && (pay.length !== 4 || pay.includes(null))) return null;
  return {
    run: draft.run,
    dayType: draft.dayType,
    weekdays: draft.weekdays,
    operatedByExtraBoard: byExtraBoard,
    start: first.leave,
    end: last.arrive,
    startPlace: first.places[0]!,
    endPlace: last.places.at(-1)!,
    startDivision: divisionOf(first.places[0]!),
    endDivision: divisionOf(last.places.at(-1)!),
    // Extra board runs print no on-duty time. Their paid time is the whole spread, so it is the same figure.
    onDuty: draft.onDuty ?? paid,
    spread: draft.spread[0],
    spreadExtra: draft.spread[1] ?? null,
    driving,
    paid,
    payRates: byExtraBoard ? null : (pay as [string, string, string, string]),
    segments: draft.segments,
  };
}

/** The report numbers its own pages, so a missing page shows up as a gap. */
function checkPageNumbers(pages: TextLine[][], issues: Issue[]) {
  pages.forEach((page, i) => {
    const printed = /Page (\d+)$/.exec(page.at(-1)?.text ?? '')?.[1];
    if (Number(printed) !== i + 1) {
      issues.push({ severity: 'error', where: `page ${page[0]?.page}`, message: `Expected report page ${i + 1}, found ${printed ?? 'none'}` });
    }
  });
}

function checkRunbook(book: Runbook, driverOff: Map<number, string>) {
  const { issues } = book;
  const error = (where: string, message: string) => issues.push({ severity: 'error', where, message });
  if (!book.runDays.length) error('book', 'No runs were read');
  if (!book.rosters.length) error('book', 'No rosters were read');

  const byKey = new Map<string, RunDay>();
  const offTotals: string[] = [];
  for (const day of book.runDays) {
    const where = `run ${day.run} ${day.dayType}`;
    const key = `${day.run}/${day.dayType}`;
    if (byKey.has(key)) error(where, 'Listed twice');
    byKey.set(key, day);

    if (day.end - day.start !== day.spread) error(where, `Spread is ${fmt(day.spread)} but the times span ${fmt(day.end - day.start)}`);
    const driving = day.segments
      .filter((s) => !['report', 'sign_on', 'turn_in'].includes(s.kind))
      .reduce((sum, s) => sum + s.arrive - s.leave, 0);
    if (driving !== day.driving) offTotals.push(where);
    day.segments.forEach((s, i) => {
      if (s.arrive < s.leave || (i > 0 && s.leave < day.segments[i - 1]!.arrive)) error(where, `Line ${i + 1} is out of time order`);
    });
    if (day.startDivision === null) issues.push({ severity: 'review', where, message: `Starts at ${day.startPlace}, which is not a division` });
  }

  // Both known books print a driving total up to 29 minutes below the sum of the lines for many weekend runs,
  // although each line agrees with its own times. The lines are right, so this is not treated as a misread.
  if (offTotals.length) {
    issues.push({ severity: 'review', where: 'book', message: `Printed driving total differs from the sum of the lines for ${offTotals.length} runs: ${offTotals.join(', ')}` });
  }

  // Every run a roster works must be in the book for that day, and every run must be on a roster.
  const used = new Set<string>();
  for (const roster of book.rosters) {
    roster.week.forEach((run, weekday) => {
      if (run === null) return;
      const type = weekday === 0 ? 'sunday' : weekday === 6 ? 'saturday' : 'weekday';
      const day = byKey.get(`${run}/${type}`);
      if (!day?.weekdays.includes(weekday)) error(`roster ${roster.roster}`, `Works run ${run} on weekday ${weekday}, which the book does not list`);
      used.add(`${run}/${type}`);
    });
    const expected = [...roster.week.keys()].filter((d) => roster.week[d] === null);
    const text = driverOff.get(roster.roster);
    if (!roster.groupRelief && text !== undefined) {
      const names = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
      const printed = names.flatMap((n, i) => (text.includes(n) ? [i] : []));
      if (printed.join() !== expected.join()) error(`roster ${roster.roster}`, `Days off differ: "${text}" against the duty break down`);
    }
  }
  for (const [key, day] of byKey) {
    if (!used.has(key) && !day.operatedByExtraBoard) error(`run ${key}`, 'On no roster in the duty break down');
  }
}
