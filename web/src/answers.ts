// How long an answer of the API counts as new, so that the site asks again only when something may have changed.
// No browser and no network here, so that it can be tested by itself.
import type { Day, Schedule } from '../../src/api/types.ts';

/** An answer kept on this device. */
export interface Answer<T = unknown> { data: T; /** When it came from the server. */ savedAt: string }

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Answers that are not kept, such as the coordinator's lists, are read again this often while the page is open. */
export const SHORT = 5 * MINUTE;

const isDay = (path: string) => path.startsWith('day?');

/** Only what drivers see again and again. */
export const isKept = (path: string) => isDay(path) || path.startsWith('run?') || path === 'analysis';

/** For how long an answer is shown without asking the server. `today` is the Pacific date. */
export function lifetime(path: string, data: unknown, today: string): number {
  if (!isKept(path)) return SHORT;
  // These follow the runbook, which does not change during a shake-up.
  if (!isDay(path)) return 24 * HOUR;
  const { date, markupConfirmedAt, markupUnchecked } = data as Day;
  if (date < today) return 24 * HOUR;
  // A mark-up changes only if somebody corrects it. That is more likely while the coordinator has not checked it.
  if (markupConfirmedAt) return typeof markupUnchecked === 'number' ? 15 * MINUTE : HOUR;
  // The mark-up of a day comes the day before, so this is what drivers are waiting for.
  return Date.parse(date) - Date.parse(today) <= 24 * HOUR ? SHORT : HOUR;
}

type SavedSchedule = Schedule & { savedAt: string };

/** Whether a newer saved schedule tells that a mark-up came in, or was corrected, after this answer. */
export function isOvertaken(path: string, { data, savedAt }: Answer, schedule: SavedSchedule | null): boolean {
  if (!isDay(path) || !schedule || schedule.savedAt <= savedAt) return false;
  const { date, markupConfirmedAt } = data as Day;
  const known = schedule.days.find((d) => d.date === date);
  return known !== undefined && known.markupConfirmedAt !== markupConfirmedAt;
}

/** Whether the answer can be shown without asking the server. */
export function isFresh(path: string, { data, savedAt }: Answer, today: string, now: number, schedule: SavedSchedule | null): boolean {
  const age = now - Date.parse(savedAt);
  // A negative age means that the clock of the device was changed.
  return age >= 0 && age < lifetime(path, data, today) && !isOvertaken(path, { data, savedAt }, schedule);
}
