/** Small readers for the notations used across the source files. */

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * Reads a HASTUS time such as `437a`, `1202p` or `1253x` as minutes after midnight of the service day.
 * `x` means after midnight on the next calendar day, so `1253x` is 1493. Returns null if it is not a time.
 */
export function parseTime(text: string): number | null {
  const m = /^(\d{1,2})(\d{2})([apx])$/.exec(text.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const base = (hour % 12) * 60 + minute;
  return base + (m[3] === 'p' ? 720 : m[3] === 'x' ? 1440 : 0);
}

/** Longer than any run or show-up. An end that would make it longer is a mistake, not a time after midnight. */
const LONGEST = 16 * 60;

/** A time in 24-hour notation: `7:05`, `23:00`, or `1300` without the colon when the hour cannot be a 12-hour one. */
export const is24Hour = (text: string) => /^(\d{1,2}:\d{2}|(1[3-9]|2\d)\d{2})$/.test(text.trim());

/**
 * Reads a time of the mark-up, in either notation: `437a` or `4:37a`, and `13:00`. 24-hour notation does not say
 * whether an end is after midnight, so give the start as `after`: `0:53` after `16:10` is 1493.
 */
export function parseClock(text: string, after: number | null = null): number | null {
  const plain = text.trim().toLowerCase();
  if (!is24Hour(plain)) return parseTime(plain.replace(/^(\d{1,2}):(\d{2})([apx])$/, '$1$2$3'));
  const digits = plain.replace(':', '');
  const hour = Number(digits.slice(0, -2));
  const minute = Number(digits.slice(-2));
  // Some schedules count on after midnight: 24:53.
  if (hour > 29 || minute > 59) return null;
  const time = hour * 60 + minute;
  return after !== null && time <= after && time + 1440 - after <= LONGEST ? time + 1440 : time;
}

/** Reads `8h36` as 516 minutes. */
export function parseDuration(text: string): number | null {
  const m = /^(\d{1,3})h(\d{2})$/.exec(text.trim());
  if (!m || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Pay stays a string so that no cents are lost to floating point. */
export function parseMoney(text: string): string | null {
  const m = /^\$?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})$/.exec(text.trim());
  return m ? `${m[1]!.replaceAll(',', '')}.${m[2]}` : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** Reads `01/10/2027` or `January 10, 2027` (with or without a weekday in front) as `2027-01-10`. */
export function parseDate(text: string): string | null {
  const numeric = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(text);
  if (numeric) return isoDate(Number(numeric[3]), Number(numeric[1]), Number(numeric[2]));
  const long = /\b([A-Za-z]{3,9})\.? (\d{1,2}), ?(\d{4})\b/.exec(text);
  if (!long) return null;
  const month = MONTHS.indexOf(long[1]!.slice(0, 3).toLowerCase());
  return month < 0 ? null : isoDate(Number(long[3]), month + 1, Number(long[2]));
}

/** Reads `2-Jan` as the first such date on or after the date of the list it is printed on. */
export function parseDayMonth(text: string, listDate: string): string | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})\.?$/.exec(text.trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2]!.toLowerCase());
  if (month < 0) return null;
  const year = Number(listDate.slice(0, 4));
  const sameYear = isoDate(year, month + 1, Number(m[1]));
  if (sameYear && sameYear >= listDate) return sameYear;
  return isoDate(year + 1, month + 1, Number(m[1]));
}

/** Weekday of an ISO date, 0 for Sunday. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Every sign-up starts on a Sunday, so any other day is a misprint or a misread. */
export const notSunday = (date: string) => ({
  severity: 'error' as const, where: 'effective date', message: `${date} is a ${WEEKDAYS[weekdayOf(date)]}, but a sign-up starts on a Sunday`,
});

const DAYS_OFF: Record<string, number[]> = {
  SS: [6, 0], SM: [0, 1], MT: [1, 2], TW: [2, 3], WT: [3, 4], TF: [4, 5], FS: [5, 6],
};

/** Days off codes: two weekdays, plus `H` when holidays are off too. */
export function parseDaysOff(code: string): { weekdays: number[]; holidays: boolean } | null {
  const m = /^(SS|SM|MT|TW|WT|TF|FS)(H?)$/.exec(code.trim());
  return m ? { weekdays: DAYS_OFF[m[1]!]!, holidays: m[2] === 'H' } : null;
}

/**
 * Division of a place that is a bus yard, or null elsewhere.
 * D is the yard, G the yard as a stop, R1 to R4 relief at the yard. R5 and up are street relief points.
 */
export function divisionOf(place: string): number | null {
  const m = /^\(?[DGR]([1-4])\)?$/i.exec(place.trim());
  return m ? Number(m[1]) : null;
}

/**
 * Key used to recognise the same printed name in different files: letters only, accents removed,
 * and capital I, lowercase l, 1 and | treated as one letter, because scans cannot tell them apart.
 */
export function nameKey(name: string): string {
  return name
    .replace(/[Il1|]/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/l/g, 'i')
    .replace(/[^a-z]+/g, ' ')
    .trim();
}
