import type { Schedule } from '../../src/api/types.ts';
import type { Answer } from './answers.ts';
import { loadSession, request } from './session.ts';

export interface Saved extends Schedule { savedAt: string }

/** Everything in here is removed at logout. */
export const CACHE = 'xb-data';
const KEY = 'schedule';
const FRESH_MS = 6 * 60 * 60_000;
/** Answers of the API. The number is their format: raise it when a page needs something that older answers do not have. */
const ANSWERS = 'xb-answers';
const FORMAT = 1;
const answerKey = (path: string) => `answers/${FORMAT}/${path}`;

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

/** An answer kept on this device, or null. */
export async function readAnswer<T>(path: string): Promise<Answer<T> | null> {
  try {
    return ((await (await (await caches.open(ANSWERS)).match(answerKey(path)))?.json()) as Answer<T> | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Keeps an answer for the driver who asked for it, unless that driver has logged out since. */
export async function keepAnswer(path: string, answer: Answer, token: string): Promise<void> {
  if (loadSession()?.token !== token) return;
  try {
    await (await caches.open(ANSWERS)).put(answerKey(path), Response.json(answer));
    if (loadSession()?.token !== token) await clearAnswers();
  } catch {
    // The browser refuses storage. The site asks the server each time.
  }
}

async function drop(cache: string): Promise<void> {
  try {
    await caches.delete(cache);
  } catch {
    // Nothing was stored.
  }
}
export const clearAnswers = () => drop(ANSWERS);

/** The schedule and the answers are for drivers only, so they leave the device with the login. */
export async function clearSaved(): Promise<void> {
  memory = null;
  await Promise.all([drop(CACHE), clearAnswers()]);
}
