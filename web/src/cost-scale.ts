import { useEffect, useState } from 'react';
import type { Analysis } from '../../src/api/types.ts';
import { costScale, type CostScale } from './analysis-data.ts';
import { CACHE } from './offline.ts';
import { loadSession, request } from './session.ts';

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
      const { signups } = await request<Analysis>('analysis', token);
      const next = Object.fromEntries(signups.map((s) => [s.start, costScale(s.runs)]));
      if (!left) setScales(next);
      await keep({ readAt: Date.now(), scales: next }, token);
    })().catch(() => {}); // Without it the runs only have no cost bar.
    return () => { left = true; };
  }, [token, start]);
  return (start && scales[start]) || null;
}
