import { crop, darkestChannel, findRules, findSlope, lightestChannel, prepareCell, straighten, type Gray, type Rgb } from './images.ts';
import type { Ocr, OcrWord } from './ocr.ts';
import type { Issue, Markup, OpenRun, ShowUp } from './types.ts';
import { is24Hour, parseClock, parseDate, WEEKDAYS, weekdayOf } from './values.ts';

/** One page after text recognition: its lines of words, and the heights of the rules that split the table. */
export interface MarkupPage {
  lines: OcrWord[][];
  rules: number[];
}

/** Below this the text reader is unsure, and the value is read again on its own. */
const SURE = 80;

export async function readMarkup(scans: Rgb[], ocr: Ocr): Promise<Markup> {
  const pages: MarkupPage[] = [];
  const issues: Issue[] = [];
  for (const [index, scan] of scans.entries()) {
    const image = straighten(darkestChannel(scan), findSlope(lightestChannel(scan)));
    const lines = await ocr.page(image);
    for (const line of lines) for (const word of line) await readAgain(word, image, ocr, issues, index + 1);
    const rules = findRules(image, 'rows', Math.round(image.width * 0.05), Math.round(image.width * 0.93), 0.85, 215);
    pages.push({ lines, rules: rules.map((r) => (r.start + r.end) / 2) });
  }
  const markup = parseMarkup(pages);
  markup.issues.push(...issues);
  return markup;
}

/** Reads a doubtful time or number a second time with only the characters it can hold. */
async function readAgain(word: OcrWord, image: Gray, ocr: Ocr, issues: Issue[], page: number) {
  const isTime = parseClock(word.text) !== null;
  if (word.confidence >= SURE || (!isTime && !/^\d{1,4}$/.test(word.text))) return;
  const pad = 8;
  const cell = crop(image, Math.max(0, word.x0 - pad), Math.max(0, word.y0 - pad), Math.min(image.width, word.x1 + pad), Math.min(image.height, word.y1 + pad));
  const second = await ocr.line(prepareCell(cell), isTime ? '0123456789:apx' : '0123456789');
  if (second.text !== word.text) {
    issues.push({ severity: 'review', where: `page ${page}`, message: `Unclear value: read as "${word.text}" and as "${second.text}"` });
  }
}

export function isMarkup(lines: string[]): boolean {
  return lines.some((l) => /Rotation list result|Workdays to Cover/i.test(l));
}

/** The text reader takes a zero for the letter O, or for both: `div0o1` is div01. */
const division = (text: string) => {
  const m = /^d[il1]v[0oO]{1,2}([1-4])$/i.exec(text);
  return m ? Number(m[1]) : null;
};

/**
 * A show-up code: division, one or two letters and a number, such as D1WP1, D1P01 or D1NP1.
 * The text reader can add the letter O before, after or on both sides of a zero: `D1PO0O7` is D1P07.
 */
const showUpCode = (text: string) => {
  const m = /^(D\d[A-NP-Z]{1,2})([\dO]{1,4})$/.exec(text);
  const number = m?.[2]!.replace(/[0O]*O[0O]*/g, '0');
  return number && /^\d{1,2}$/.test(number) ? `${m![1]}${number}` : null;
};

/** The text reader takes a capital I at the start of a name for a small l. */
export function fixName(name: string): string {
  return name.replace(/(^|[\s-])l(?=[a-z])/g, (all, before: string, at: number) => (/^ll+$/.test(name.slice(at + before.length).split(/\s/)[0]!) ? all : `${before}I`));
}

export function parseMarkup(pages: MarkupPage[]): Markup {
  const issues: Issue[] = [];
  const showUps: ShowUp[] = [];
  const openRuns: OpenRun[] = [];
  let serviceDate: string | null = null;
  let hasOpenRuns = false;

  pages.forEach((page, index) => {
    const where = `page ${index + 1}`;
    const text = page.lines.map((l) => l.map((w) => w.text).join(' '));
    const error = (message: string) => issues.push({ severity: 'error', where, message });

    const date = parseDate(text.find((t) => /^Date/.test(t)) ?? '');
    if (!date) error('Date not found');
    else if (serviceDate && serviceDate !== date) error(`Date ${date} differs from ${serviceDate} on the first page`);
    serviceDate ??= date;
    const printedDay = /Mark[- ]?Up (Sun|Mon|Tue|Wed|Thu|Fri|Sat)/i.exec(text.join('\n'))?.[1];
    if (date && printedDay && printedDay !== WEEKDAYS[weekdayOf(date)]) error(`${date} is not a ${printedDay}`);

    const footer = text.findIndex((t) => t.startsWith('HASTUS'));
    if (footer < 0) error('End of the page not found');
    const bodyEnd = footer < 0 ? page.lines.length : footer;

    const openHeader = text.findIndex((t) => /^Duty From Start End To$/.test(t));
    if (text.some((t) => /Workdays to Cover/i.test(t))) {
      if (openHeader < 0) return void error('Open runs table header not found');
      hasOpenRuns = true;
      for (const line of page.lines.slice(openHeader + 1, bodyEnd)) {
        const [run, from, start, end, to, ...rest] = line.map((w) => w.text);
        const row = {
          run: /^\d{1,4}$/.test(run ?? '') ? Number(run) : null,
          fromDivision: division(from ?? ''), toDivision: division(to ?? ''),
          start: parseClock(start ?? ''), end: parseClock(end ?? '', parseClock(start ?? '')),
        };
        if (rest.length || Object.values(row).includes(null)) error(`Open run not understood: ${line.map((w) => w.text).join(' ')}`);
        else openRuns.push(row as OpenRun);
      }
      return;
    }

    const board = /Div[0oO]([1-4]).*Rotation list result/i.exec(text.join('\n'))?.[1];
    const header = text.findIndex((t) => /^Name (Start Duty|Duty Start) To End/.test(t));
    if (!board || header < 0) return void error('Neither a rotation list nor a list of open runs');
    const column = (name: string) => page.lines[header]!.find((w) => w.text.startsWith(name))!;
    // Names end well before the next column, Start or Duty, whose values are right aligned under the heading.
    const nameLimit = Math.min(column('Start').x0, column('Duty').x0) - 100;
    const emLimit = page.lines[header]!.find((w) => /^Em/.test(w.text))?.x0 ?? Infinity;

    page.lines.slice(header + 1, bodyEnd).forEach((line, i) => {
      const name = fixName(line.filter((w) => w.x0 < nameLimit).map((w) => w.text).join(' '));
      const cells = line.filter((w) => w.x0 >= nameLimit);
      const top = line[0]!.y0;
      // Rules below the heading split the drivers into groups.
      const headerBottom = page.lines[header]![0]!.y1;
      const section = 1 + page.rules.filter((y) => y > headerBottom + 45 && y < top).length;
      const row: ShowUp = { division: Number(board), position: i + 1, section, name, status: 'blank', code: null, start: null, end: null };
      const bad: string[] = [];
      for (const cell of cells) {
        const time = parseClock(cell.text, row.start);
        if (time !== null && row.start === null) row.start = time;
        else if (time !== null && row.end === null) row.end = time;
        else if (showUpCode(cell.text)) row.code = showUpCode(cell.text);
        else if (cell.text === 'OFF') row.status = 'off';
        // The small x under Em... is sometimes read as a star.
        else if (/^[x×*]$/i.test(cell.text) && cell.x0 >= emLimit - 60) row.status = 'unavailable';
        else if (division(cell.text) === null) bad.push(cell.text);
      }
      const label = `division ${board}, line ${i + 1}`;
      if (row.start !== null || row.end !== null || row.code) {
        if (row.start === null || row.end === null || !row.code || row.end <= row.start || row.status !== 'blank') {
          issues.push({ severity: 'error', where: label, message: 'Show-up is incomplete or its times are out of order' });
        }
        row.status = 'show_up';
      }
      if (bad.length) issues.push({ severity: 'error', where: label, message: `Not understood: ${bad.join(' ')}` });
      if (!/^[A-Z][A-Za-z.'’-]*( [A-Za-z.'’()-]+)+$/.test(name)) issues.push({ severity: 'review', where: label, message: `Unusual name: ${name}` });
      showUps.push(row);
    });
  });

  // In a mark-up with times such as 7:00p, a plain 7:00 may have lost its letter.
  const clocks = pages.flatMap((page, index) => page.lines.flat().map((w) => ({ text: w.text, where: `page ${index + 1}` }))).filter((w) => parseClock(w.text) !== null);
  if (clocks.some((w) => !is24Hour(w.text))) {
    for (const { text, where } of clocks) {
      if (is24Hour(text) && /^(0?[1-9]|1[0-2]):/.test(text)) issues.push({ severity: 'review', where, message: `${text} has no a or p, so it was read as a 24-hour time` });
    }
  }

  if (!serviceDate) throw new Error('Could not read the date of the mark-up.');
  if (!hasOpenRuns) issues.push({ severity: 'review', where: 'mark-up', message: 'No page of open runs' });
  if (!showUps.length) issues.push({ severity: 'review', where: 'mark-up', message: 'No rotation list' });

  // The codes of a group are numbered from 1, not always in the order of the list, so a misread or skipped line shows up here.
  const groups = new Map<string, number[]>();
  for (const row of showUps) {
    const m = row.code && /^(D(\d)[A-Z]+)(\d+)$/.exec(row.code);
    if (!m) continue;
    const where = `division ${row.division}, line ${row.position}`;
    const numbers = groups.get(m[1]!) ?? [];
    if (Number(m[2]) !== row.division) issues.push({ severity: 'review', where, message: `Code ${row.code} is of another division` });
    if (numbers.includes(Number(m[3]))) issues.push({ severity: 'review', where, message: `Code ${row.code} is listed twice` });
    groups.set(m[1]!, [...numbers, Number(m[3])]);
  }
  for (const [group, numbers] of groups) {
    const missing = Array.from({ length: Math.max(...numbers) }, (_, i) => i + 1).filter((n) => !numbers.includes(n));
    if (missing.length) issues.push({ severity: 'review', where: `division ${group[1]}`, message: `No show-up with code ${missing.map((n) => group + n).join(', ')}` });
  }
  const seen = new Set<number>();
  for (const open of openRuns) {
    if (open.end <= open.start) issues.push({ severity: 'error', where: `run ${open.run}`, message: 'Ends before it starts' });
    if (seen.has(open.run)) issues.push({ severity: 'error', where: `run ${open.run}`, message: 'Listed as open twice' });
    seen.add(open.run);
  }
  return { kind: 'markup', serviceDate, showUps, openRuns, issues };
}
