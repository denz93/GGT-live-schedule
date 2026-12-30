import type { ClientBase } from 'pg';
import { nameKey } from './values.ts';

const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);

/** Suffixes are folded the same way as names, where l and I are one letter. */
const words = (key: string) => key.split(' ').filter((w) => w && !SUFFIXES.has(w));

/**
 * The one driver a differently written name probably means, or null if none or several fit.
 * This is only ever a suggestion: a person confirms it before it is used.
 *
 * Fits: every word of the shorter name is in the longer one (middle names and suffixes come and go),
 * and at least two words are the same, or one word is a letter away (a misread).
 */
export function suggestDriver(name: string, drivers: { id: string; name: string }[]): string | null {
  const wanted = words(nameKey(name));
  const fits = (test: (known: string[]) => boolean) => drivers.filter((d) => test(words(nameKey(d.name))));
  const contained = fits((known) => {
    const [short, long] = wanted.length <= known.length ? [wanted, known] : [known, wanted];
    return short.length >= 2 && short.every((w) => long.includes(w));
  });
  if (contained.length) return contained.length === 1 ? contained[0]!.id : null;
  const near = fits((known) => {
    if (wanted.length < 2 || known.length < 2) return false;
    const [short, long] = wanted.length <= known.length ? [wanted, known] : [known, wanted];
    const missing = short.filter((w) => !long.includes(w));
    return missing.length === 1 && long.some((w) => !short.includes(w) && oneLetterApart(w, missing[0]!));
  });
  return near.length === 1 ? near[0]!.id : null;
}

export function oneLetterApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 3) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}

/** Suggests a driver for every printed name that matches nobody yet. Returns the names left without one. */
export async function suggestAliases(db: ClientBase): Promise<string[]> {
  const drivers = (await db.query<{ id: string; name: string }>('SELECT id, name FROM driver')).rows;
  const unknown = await db.query<{ name_key: string; printed_name: string }>(`
    SELECT name_key, min(printed_name) AS printed_name
    FROM (SELECT name_key, printed_name FROM board_status UNION ALL SELECT name_key, printed_name FROM show_up) n
    WHERE NOT EXISTS (SELECT FROM driver_alias a WHERE a.name_key = n.name_key)
    GROUP BY name_key ORDER BY name_key`);
  const left: string[] = [];
  for (const { name_key, printed_name } of unknown.rows) {
    const driver = suggestDriver(printed_name, drivers);
    if (!driver) {
      left.push(printed_name);
      continue;
    }
    await db.query('INSERT INTO driver_alias (name_key, printed_name, driver_id, confirmed) VALUES ($1, $2, $3, false)', [name_key, printed_name, driver]);
  }
  return left;
}
