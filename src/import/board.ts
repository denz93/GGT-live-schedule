import { crop, darkestChannel, findRules, findSlope, lightestChannel, prepareCell, straighten, type Gray, type Rgb } from './images.ts';
import { fixName } from './markup.ts';
import type { Ocr } from './ocr.ts';
import type { Board, BoardEntry, Issue } from './types.ts';
import { nameKey, parseDate, parseDayMonth, parseDaysOff } from './values.ts';

export interface Cell {
  text: string;
  confidence: number;
}

/** Below this a cell is sent to a person. */
const SURE = 60;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Finds the drawn table on each page, cuts it into cells and reads them one by one. */
export async function readBoard(scans: Rgb[], ocr: Ocr): Promise<Board> {
  const pages: Cell[][][] = [];
  for (const [index, scan] of scans.entries()) {
    const black = lightestChannel(scan);
    const slope = findSlope(black);
    const lines = straighten(black, slope);
    // Orange, yellow and green print only stands out in the darkest channel; coloured fills only disappear in the lightest.
    const ink = straighten(darkestChannel(scan), slope);
    const { width } = lines;
    const rows = findRules(lines, 'rows', Math.round(width * 0.25), Math.round(width * 0.75), 0.8, 130, 2);
    if (rows.length < 3) throw new Error(`Page ${index + 1}: this is neither a mark-up nor a hold-down list, or the scan is too unclear.`);
    const columns = findRules(lines, 'columns', rows[0]!.start, rows.at(-1)!.end, 0.7, 130, 2);
    if (columns.length !== 5) throw new Error(`Page ${index + 1}: expected a table of 4 columns, found ${columns.length - 1}.`);

    const page: Cell[][] = [];
    for (let r = 0; r + 1 < rows.length; r++) {
      const y0 = rows[r]!.end + 2;
      const y1 = rows[r + 1]!.start;
      if (y1 - y0 < 15) continue;
      const cells: Cell[] = [];
      for (let c = 0; c < 4; c++) {
        const x0 = columns[c]!.end + 3;
        const x1 = columns[c + 1]!.start - 2;
        const inkCell = crop(ink, x0, y0, x1, y1);
        const filled = median(inkCell) < 225;
        cells.push(await readCell(filled ? crop(lines, x0, y0, x1, y1) : inkCell, c, filled, ocr));
      }
      page.push(cells);
    }
    pages.push(page);
  }
  return parseBoard(pages);
}

function median(image: Gray): number {
  const counts = new Uint32Array(256);
  for (const v of image.data) counts[v]!++;
  let sum = 0;
  for (let v = 0; v < 256; v++) if ((sum += counts[v]!) * 2 >= image.data.length) return v;
  return 255;
}

async function readCell(image: Gray, column: number, filled: boolean, ocr: Ocr): Promise<Cell> {
  const paper = median(image);
  // Keep only the part that has ink: a wide empty cell confuses the text reader.
  let x0 = image.width;
  let x1 = -1;
  for (let x = 0; x < image.width; x++) {
    let marks = 0;
    for (let y = 0; y < image.height; y++) if (image.data[y * image.width + x]! < paper - 70) marks++;
    if (marks >= 2) {
      x0 = Math.min(x0, x);
      x1 = x;
    }
  }
  if (x1 - x0 < 5) return { text: '', confidence: 100 };
  const part = crop(image, Math.max(0, x0 - 4), 0, Math.min(image.width, x1 + 5), image.height);
  const allowed = filled ? '' : ['', `${LETTERS},.'- `, `${LETTERS} `, ''][column]!;
  const first = await ocr.line(prepareCell(part), allowed);
  if (column !== 0 || filled || /^\d+$/.test(first.text)) return first;
  // A lone digit is sometimes taken for a letter. Read it again as a single word of digits.
  const second = await ocr.line(prepareCell(part), '0123456789', 'word');
  return second.text ? second : first;
}

/** Turns the text of the cells into board entries. */
export function parseBoard(pages: Cell[][][]): Board {
  const issues: Issue[] = [];
  const entries: BoardEntry[] = [];
  let listDate: string | null = null;

  pages.forEach((page, index) => {
    let division: number | null = null;
    let night = false;
    page.forEach((cells, r) => {
      const [number, name, off, note] = cells.map((c) => c.text.trim()) as [string, string, string, string];
      const where = `page ${index + 1}, row ${r + 1}`;
      const add = (severity: Issue['severity'], message: string) => issues.push({ severity, where, message });

      const title = /Division ([1-4]) Seniority/i.exec(name);
      if (title) {
        division = Number(title[1]);
        night = false;
        const date = parseDate(note);
        if (!date) add('error', 'List date not read');
        else if (listDate && date !== listDate) add('error', `List date ${date} differs from ${listDate}`);
        listDate ??= date;
        return;
      }
      if (/Night Board/i.test(name)) {
        night = true;
        return;
      }
      if (/^Name$/i.test(name) || ![number, name, off, note].some((t) => /[A-Za-z0-9]/.test(t))) return;
      // Scraps of the table's own rules at the foot of a page, not a row.
      if (!number && !name && !off && cells[3]!.confidence < SURE) return;
      if (!division || !listDate) return add('error', 'Row outside any division table');

      if (!name) return add('error', 'Row without a name');
      const entry: BoardEntry = {
        division, nightBoard: night, position: Number(number), name: fixName(name), daysOff: null,
        status: night ? 'nights' : 'available', holdDownRun: null, otherDivision: null, until: null, untilFurtherNotice: false,
      };
      if (!/^\d{1,3}$/.test(number)) {
        add('review', 'Position is not a number');
        entry.position = 0;
      }
      if (off) {
        entry.daysOff = readDaysOff(off);
        if (!entry.daysOff) add('error', `Days off not understood: ${off}`);
      }
      if (note) readNote(entry, note, listDate, add);
      else if (!off) add('review', 'Neither days off nor a status');
      if (cells.some((c) => c.text && c.confidence < SURE)) add('review', 'Hard to read. Compare this row with the scan');
      if (!/^[A-Z][A-Za-z.'’-]+,? ([A-Z][A-Za-z.'’-]*)( [A-Za-z.]+)*$/.test(entry.name)) add('review', `Unusual name: ${name}`);
      entries.push(entry);
    });
  });
  if (!listDate) throw new Error('Could not read the date of the hold-down list.');
  checkBoard(entries, issues);
  return { kind: 'board', listDate, entries, issues };
}

function readDaysOff(text: string): string | null {
  const code = text.toUpperCase().replace(/[^A-Z]/g, '');
  return parseDaysOff(code) ? code : null;
}

const PAIR = '(SSH?|SMH?|MTH?|TWH?|WTH?|TFH?|FSH?)';

/**
 * Reads the last column. For an absence it keeps only that the driver is away, and until when.
 * The reason is private: it is not stored, and the messages below must not repeat the text either.
 */
export function readNote(entry: BoardEntry, note: string, listDate: string, add: (severity: Issue['severity'], message: string) => void) {
  // The text reader sometimes takes the F of TFN (until further notice) for an E.
  const text = note.replace(/\s+/g, ' ').trim().replace(/\bTEN\b/g, 'TFN');
  const other = /^(NOVX|SROX)$/i.exec(text);
  if (other) {
    entry.status = 'other_division';
    entry.otherDivision = other[1]!.toUpperCase() === 'NOVX' ? 2 : 3;
    return;
  }
  const nights = new RegExp(`^Nights ${PAIR}$`, 'i').exec(text);
  if (nights) {
    entry.status = 'nights';
    entry.daysOff = nights[1]!.toUpperCase();
    return;
  }
  const until = (value: string) => {
    entry.untilFurtherNotice = value === 'TFN';
    entry.until = entry.untilFurtherNotice ? null : parseDayMonth(value, listDate);
  };
  const hold = new RegExp(`^(\\d{1,4}) ${PAIR} (TFN|\\d{1,2}-[A-Z][a-z]{2})\\.?$`).exec(text);
  if (hold) {
    entry.status = 'hold_down';
    entry.holdDownRun = Number(hold[1]);
    entry.daysOff = hold[2]!;
    until(hold[3]!);
    return;
  }

  entry.status = 'unavailable';
  const known = /^(Inactive|Ext\.? S\/L|Vac\.?|ATU V\.?P\.?)( |$)/i.test(text);
  if (!known) add('error', 'Status not understood. Compare this row with the scan');
  const ends = text.match(/\bTFN\b|\b\d{1,2}-[A-Z][a-z]{2}\b/g) ?? [];
  if (ends[0]) until(ends[0]);
  else if (/^Ext/i.test(text)) add('review', 'No end date read for this absence');
  if (ends.length > 1) add('review', 'More than one end date for an absence; the first is used');
  const off = new RegExp(`\\(${PAIR}\\)`).exec(text);
  if (off) entry.daysOff ??= off[1]!;
}

/** The same driver appears in more than one table, which gives a second reading to compare with. */
function checkBoard(entries: BoardEntry[], issues: Issue[]) {
  for (const group of Map.groupBy(entries, (e) => `${e.division}/${e.nightBoard}`).values()) {
    // Positions only go up. If just one number fits between two neighbours, an unclear reading must be that number.
    group.forEach((e, i) => {
      const above = group[i - 1]?.position;
      const below = group[i + 1]?.position;
      if (above !== undefined && below === above + 2 && e.position !== above + 1) e.position = above + 1;
    });
  }
  const main = entries.filter((e) => !e.nightBoard);
  const review = (e: BoardEntry, message: string) =>
    issues.push({ severity: 'review', where: `division ${e.division}${e.nightBoard ? ' night board' : ''}, position ${e.position}`, message });

  for (const group of Map.groupBy(entries, (e) => `${e.division}/${e.nightBoard}`).values()) {
    group.forEach((e, i) => {
      if (e.position < 1 || (i > 0 && e.position <= group[i - 1]!.position)) review(e, 'Position is not higher than the row above');
    });
  }
  const same = (a: BoardEntry, b: BoardEntry) => a.position === b.position && nameKey(a.name) === nameKey(b.name);
  for (const e of main) {
    if (e.status === 'nights') {
      const row = entries.find((n) => n.nightBoard && n.division === e.division && same(n, e));
      if (!row) review(e, 'Marked as nights but not found on the night board under the same position and name');
      else if (row.daysOff !== e.daysOff) review(e, 'Days off differ from the night board');
    }
    if (e.status === 'other_division' && !main.some((o) => o.division === e.otherDivision && same(o, e))) {
      review(e, `Not found in division ${e.otherDivision} under the same position and name`);
    }
  }
  for (const n of entries.filter((e) => e.nightBoard)) {
    if (!main.some((e) => e.division === n.division && e.status === 'nights' && same(e, n))) review(n, 'On the night board but not marked as nights above');
  }
}
