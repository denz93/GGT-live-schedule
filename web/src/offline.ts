import type { Schedule } from '../../src/api/types.ts';
import { loadSession, request } from './session.ts';

export interface Saved extends Schedule { savedAt: string }

/** Everything in here is removed at logout. */
export const CACHE = 'xb-data';
const KEY = 'schedule';
const FRESH_MS = 60 * 60_000;

let memory: Saved | null = null;
let saving: Promise<void> | null = null;

/** The schedule kept on this device, or null. The browser may refuse storage, and then the site needs a connection. */
export async function readSaved(): Promise<Saved | null> {
  try {
    memory ??= ((await (await (await caches.open(CACHE)).match(KEY))?.json()) as Saved | undefined) ?? null;
  } catch {
    // Same as nothing saved.
  }
  return memory;
}

/** Downloads the schedule for use without a connection, unless there is a recent copy. Failing is fine: the old copy stays. */
export function keepSaved(token: string, { force = false } = {}): Promise<void> {
  saving ??= (async () => {
    const old = await readSaved();
    if (!force && old && Date.now() - Date.parse(old.savedAt) < FRESH_MS) return;
    const next: Saved = { ...(await request<Schedule>('schedule', token)), savedAt: new Date().toISOString() };
    // Nothing is kept for somebody who logged out while it was on its way.
    if (loadSession()?.token !== token) return;
    memory = next;
    await (await caches.open(CACHE)).put(KEY, Response.json(next));
    if (loadSession()?.token !== token) await clearSaved();
  })().catch(() => {}).finally(() => { saving = null; });
  return saving;
}

/** The schedule is for drivers only, so it leaves the device with the login. */
export async function clearSaved(): Promise<void> {
  memory = null;
  try {
    await caches.delete(CACHE);
  } catch {
    // Nothing was stored.
  }
}
