import type { TextLine } from './pdf-text.ts';
import type { Issue, SeniorityEntry, SeniorityList } from './types.ts';
import { notSunday, parseDate, parseDaysOff, weekdayOf } from './values.ts';

export function isSeniorityList(pages: TextLine[][]): boolean {
  return pages.some((p) => p.some((l) => /SENIORITY\s*LIST|^Numeric List$/.test(l.text)));
}

const DIVISIONS: Record<string, number> = { One: 1, Two: 2, Three: 3, Four: 4 };

interface NumericRow {
  bid: number;
  name: string;
  daysOff: string | null;
  division: number;
  group: SeniorityEntry['group'];
}

export function parseSeniorityList(pages: TextLine[][]): SeniorityList {
  const issues: Issue[] = [];
  const all = pages.flat().map((l) => l.text).join('\n');
  const effectiveDate = parseDate(/Signup Effective: (.+)/.exec(all)?.[1] ?? '');
  if (!effectiveDate) throw new Error('Could not read the effective date from the seniority list.');
  if (weekdayOf(effectiveDate) !== 0) issues.push(notSunday(effectiveDate));
  const revisedDate = parseDate(/Revised: (\S+)/.exec(all)?.[1] ?? '');

  const entries: SeniorityEntry[] = [];
  const numeric = new Map<number, NumericRow>();
  for (const page of pages) {
    const isNumeric = page.some((l) => l.text === 'Numeric List');
    let section: Pick<NumericRow, 'division' | 'group'> | null = null;
    for (const line of page) {
      const bad = () => issues.push({ severity: 'error', where: `page ${line.page}`, message: `Line not understood: ${line.text}` });
      if (!isNumeric) {
        if (!/^\d/.test(line.text)) continue;
        const m = /^(\d{1,3}) (.+?) (\d{1,2}\/\d{1,2}\/\d{4}) (\d{1,4})(?: ([A-Z]{2,3}))?$/.exec(line.text);
        const date = m && parseDate(m[3]!);
        if (!m || !date || (m[5] && !parseDaysOff(m[5]))) {
          bad();
          continue;
        }
        entries.push({
          seniority: Number(m[1]), name: m[2]!, seniorityDate: date, bid: Number(m[4]), daysOff: m[5] ?? null,
          division: bidDivision(Number(m[4])), group: bidGroup(Number(m[4])),
        });
        continue;
      }
      const regular = /^Division (One|Two|Three|Four)$/.exec(line.text);
      const other = /^D-(\d) (Group Relief|Extra Board)$/.exec(line.text);
      if (regular) section = { division: DIVISIONS[regular[1]!]!, group: 'regular' };
      else if (other) section = { division: Number(other[1]), group: other[2] === 'Extra Board' ? 'extra_board' : 'group_relief' };
      else if (/^\d/.test(line.text)) {
        const m = /^(\d{1,4}) (?:(SSH?|SMH?|MTH?|TWH?|WTH?|TFH?|FSH?) )?(.+)$/.exec(line.text);
        if (!m || !section) bad();
        else numeric.set(Number(m[1]), { bid: Number(m[1]), daysOff: m[2] ?? null, name: m[3]!, ...section });
      }
    }
  }

  const error = (where: string, message: string) => issues.push({ severity: 'error', where, message });
  checkOrder(entries, error);
  const bids = new Set<number>();
  for (const e of entries) {
    bids.add(e.bid);
    const row = numeric.get(e.bid);
    if (!row) {
      issues.push({ severity: 'review', where: `run ${e.bid}`, message: 'Bid by a driver but missing from the numeric list' });
      continue;
    }
    if (row.name !== e.name || row.daysOff !== e.daysOff) error(`run ${e.bid}`, 'The seniority list and the numeric list disagree');
    if (row.division !== e.division || row.group !== e.group) error(`run ${e.bid}`, 'Listed under another division or group than its number suggests');
  }
  for (const bid of numeric.keys()) if (!bids.has(bid)) error(`run ${bid}`, 'On the numeric list but bid by nobody');
  return { kind: 'seniority', effectiveDate, revisedDate, entries, issues };
}

/** What a list must have in itself, without the numeric list. The API checks it again. */
export function checkOrder(entries: SeniorityEntry[], error: (where: string, message: string) => void) {
  if (!entries.length) error('list', 'No drivers were read');
  entries.forEach((e, i) => {
    if (e.seniority !== i + 1) error(`number ${e.seniority}`, `Expected seniority number ${i + 1}`);
    if (i > 0 && e.seniorityDate < entries[i - 1]!.seniorityDate) error(`number ${e.seniority}`, 'Seniority date is earlier than the driver above');
  });
  const bids = new Set<number>();
  for (const { bid } of entries) {
    if (bids.has(bid)) error(`run ${bid}`, 'Bid by two drivers');
    bids.add(bid);
  }
}

/** Extra board places are numbered 10xx, 20xx and 30xx by division; group relief rosters are 99xx. */
export function bidGroup(bid: number): SeniorityEntry['group'] {
  if (bid >= 9900) return 'group_relief';
  return bid >= 1000 ? 'extra_board' : 'regular';
}

export function bidDivision(bid: number): number | null {
  if (bid >= 9900) return bid >= 9950 ? 2 : 1;
  if (bid >= 1000) return Math.floor(bid / 1000);
  return bid < 200 ? 1 : Math.floor(bid / 100);
}
