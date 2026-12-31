import { useEffect, useState } from 'react';
import type { Analysis } from '../../src/api/types.ts';
import { costScale, type CostScale } from './analysis-data.ts';
import { isFresh } from './answers.ts';
import { CACHE, keepAnswer, readAnswer } from './offline.ts';
import { loadSession, request } from './session.ts';
import { pacificNow } from './time.ts';

/** By the start of the shake-up. */
interface Kept { readAt: number; scales: Record<string, CostScale | null> }

const KEY = 'cost-scale';
/** A runbook does not change during a shake-up, so once a day is enough. A shake-up that is still missing is looked up sooner. */
const KNOWN_MS = 24 * 60 * 60_000;
const MISSING_MS = 10 * 60_000;

async function read(): Promise<Kept | null> {
  try {
    return ((await (await (await caches.open(CACHE)).match(KEY))?.json()) as Kept | undefined) ?? null;
  } catch {
    return null;
  }
}

async function keep(kept: Kept, token: string) {
  // Nothing is kept for somebody who logged out in the meantime. Logging out removes the whole cache.
  if (loadSession()?.token !== token) return;
  try {
    const cache = await caches.open(CACHE);
    await cache.put(KEY, Response.json(kept));
    if (loadSession()?.token !== token) await cache.delete(KEY);
  } catch {
    // The browser refuses storage. The next visit asks the server again.
  }
}

/** The same answer as on the Analysis tab, so that the server is asked only once for both. */
async function readAnalysis(token: string, start: string): Promise<Analysis> {
  const kept = await readAnswer<Analysis>('analysis');
  if (kept?.data.signups.some((s) => s.start === start) && isFresh('analysis', kept, pacificNow().date, Date.now(), null)) return kept.data;
  const data = await request<Analysis>('analysis', token);
  await keepAnswer('analysis', { data, savedAt: new Date().toISOString() }, token);
  return data;
}

/** What the runs of the shake-up that starts on `start` cost. Null until it is known. It is kept on the device, also for use without a connection. */
export function useCostScale(token: string, start: string | null): CostScale | null {
  const [scales, setScales] = useState<Kept['scales']>({});
  useEffect(() => {
    if (!start) return;
    let left = false;
    void (async () => {
      const kept = await read();
      if (left) return;
      if (kept) setScales(kept.scales);
      if (kept && Date.now() - kept.readAt < (kept.scales[start] ? KNOWN_MS : MISSING_MS)) return;
      const { signups } = await readAnalysis(token, start);
      const next = Object.fromEntries(signups.map((s) => [s.start, costScale(s.runs)]));
      if (!left) setScales(next);
      await keep({ readAt: Date.now(), scales: next }, token);
    })().catch(() => {}); // Without it the runs only have no cost bar.
    return () => { left = true; };
  }, [token, start]);
  return (start && scales[start]) || null;
}
