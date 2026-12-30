import type { ClientBase } from 'pg';
import { nameKey } from '../import/values.ts';
import { isCoordinatorPassword, issueToken, keyedHash } from './auth.ts';
import { ApiError, readJson, type Handler } from './http.ts';
import { withDb } from './pool.ts';
import { pacificToday } from './today.ts';

/** An outsider who knows a name has about 157 numbers to try, so this many wrong tries an hour are allowed for one name. */
const MAX_FAILURES = 10;

const words = (name: string) => nameKey(name.replace(/['’]/g, '')).split(' ').filter(Boolean);

/** True if every word typed is in the driver's name, in any order. One word alone is not enough. */
export function nameFits(typed: string, name: string): boolean {
  const given = new Set(words(typed));
  const known = words(name);
  return given.size >= Math.min(2, known.length) && [...given].every((w) => known.includes(w));
}

/**
 * The seniority list in effect and the next one to come. Both count, because a new driver is only on the next one, and
 * most numbers change with each sign-up. The last list counts while there is neither.
 */
const LISTS = `(
  SELECT id FROM (SELECT source_for('seniority', $1) AS id UNION SELECT source_for('seniority', (
    SELECT min(effective_date) FROM source_file WHERE kind = 'seniority' AND confirmed_at IS NOT NULL AND effective_date > $1))) l WHERE id IS NOT NULL
  UNION ALL (
    SELECT id FROM source_file WHERE kind = 'seniority' AND confirmed_at IS NOT NULL AND source_for('seniority', $1) IS NULL AND effective_date <= $1
      AND NOT EXISTS (SELECT FROM source_file n WHERE n.kind = 'seniority' AND n.confirmed_at IS NOT NULL AND n.effective_date > $1)
    ORDER BY effective_date DESC, confirmed_at DESC LIMIT 1
  ))`;

interface Bid { driver_id: string; name: string; seniority_no: number }

export async function loginDriver(db: ClientBase, name: string, seniority: number, today: string): Promise<{ id: string; name: string }> {
  const list = (await db.query<Bid>(
    `SELECT b.driver_id, d.name, b.seniority_no FROM driver_bid b JOIN driver d ON d.id = b.driver_id WHERE b.source_file_id IN ${LISTS}`, [today],
  )).rows;
  if (!list.length) throw new ApiError(503, 'No seniority list has been loaded yet, so nobody can log in.');
  const named = list.filter((d) => nameFits(name, d.name));
  // Count by driver, so that writing the same name another way does not give more tries.
  const subject = keyedHash('login', named.length ? [...new Set(named.map((d) => d.driver_id))].sort().join() : words(name).sort().join(' ')).toString('hex');
  const failures = await db.query(`SELECT FROM login_failure WHERE subject = $1 AND failed_at > now() - interval '1 hour'`, [subject]);
  if (failures.rowCount! >= MAX_FAILURES) throw new ApiError(429, 'Too many wrong tries for this name. Wait an hour and try again.');

  const driver = named.find((d) => d.seniority_no === seniority);
  if (!driver) {
    await db.query('INSERT INTO login_failure (subject) VALUES ($1)', [subject]);
    await db.query(`DELETE FROM login_failure WHERE failed_at < now() - interval '1 day'`);
    throw new ApiError(401, 'That name and seniority number do not match the seniority list.');
  }
  return { id: driver.driver_id, name: driver.name };
}

export const driverLogin: Handler = async (request) => {
  const { name, seniority } = await readJson(request, 2000);
  if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new ApiError(400, 'Enter your first and last name.');
  if (!Number.isInteger(seniority) || (seniority as number) < 1) throw new ApiError(400, 'Enter your seniority number.');
  const driver = await withDb((db) => loginDriver(db, name, seniority as number, pacificToday()));
  return { ...issueToken({ role: 'driver', driverId: driver.id }), role: 'driver', driver };
};

export const coordinatorLogin: Handler = async (request) => {
  const { password } = await readJson(request, 2000);
  if (typeof password !== 'string' || !isCoordinatorPassword(password)) throw new ApiError(401, 'Wrong password.');
  return { ...issueToken({ role: 'coordinator' }), role: 'coordinator' };
};
