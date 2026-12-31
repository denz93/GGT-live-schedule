import { useCallback, useEffect, useRef, useState } from 'react';
import { isFresh, isKept, isOvertaken, SHORT, type Answer } from './answers.ts';
import { clearAnswers, keepAnswer, readAnswer, readSaved, type Saved } from './offline.ts';
import { pacificNow } from './time.ts';

export type Session = { token: string; expiresAt: string } & ({ role: 'driver'; driver: { id: string; name: string } } | { role: 'coordinator' });

const API = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
const KEY = 'xb.session';

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing can refuse storage. The site still works, it only forgets.
  }
}

export function loadSession(): Session | null {
  const session = read<Session>(KEY);
  return session && Date.parse(session.expiresAt) > Date.now() ? session : null;
}
export function saveSession(session: Session | null) {
  if (session) write(KEY, session);
  else localStorage.removeItem(KEY);
}

/** A choice kept in this browser, separately for each driver who logs in on it. */
export function usePreference<T>(session: Session, name: string, initial: T): [T, (value: T) => void] {
  const key = `xb.${session.role === 'driver' ? session.driver.id : 'coordinator'}.${name}`;
  const [value, setValue] = useState<T>(() => read<T>(key) ?? initial);
  return [value, (next) => { setValue(next); write(key, next); }];
}

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Set by the app: called when the server no longer accepts the login. */
export const onExpired = { run: () => {} };

export async function request<T>(path: string, token?: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': body instanceof Blob ? 'application/pdf' : 'application/json' }),
      },
      ...(body === undefined ? {} : { body: body instanceof Blob ? body : JSON.stringify(body) }),
    });
  } catch {
    throw new RequestError(0, 'No connection to the server. Check your signal and try again.');
  }
  const answer = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  // The coordinator changed something, so the answers kept on this device may be wrong now.
  if (token && body !== undefined) await clearAnswers();
  if (response.ok && answer) return answer;
  if (response.status === 401 && token) onExpired.run();
  throw new RequestError(response.status, answer?.error ?? (response.status === 429 ? 'Too many tries. Wait a few minutes.' : 'The server did not answer properly. Try again in a minute.'));
}

/** How often an open page looks whether its data is too old. That alone asks the server nothing. */
const CHECK_MS = 60_000;

interface Shown<T> { path: string | null; data: T | null; error: string | null; /** When the data left the server. */ at: string | null; /** Whether it is a copy that may be out of date. */ old: boolean }
const NOTHING = { data: null, error: null, at: null, old: false };

interface FromSaved<T> {
  /** Finds the data in the saved schedule. */
  read: (saved: Saved) => T | null;
  /** Whether that is all the page needs. Otherwise it is shown only until the server answers. */
  enough?: boolean;
}

/**
 * Data from the API. An answer kept on this device is used for as long as `answers.ts` says, and only then the server
 * is asked again, also while the page stays open. `reload` always asks the server.
 */
export function useData<T>(path: string | null, token: string, fromSaved?: FromSaved<T>) {
  const [state, setState] = useState<Shown<T>>({ path: null, ...NOTHING });
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);
  const askedAt = useRef(0);
  const shown = useRef(state);
  shown.current = state;

  const reload = useCallback(() => {
    if (!path) return;
    const turn = ++latest.current;
    askedAt.current = Date.now();
    setLoading(true);
    request<T>(path, token).then(
      (data) => {
        const at = new Date().toISOString();
        if (isKept(path)) void keepAnswer(path, { data, savedAt: at }, token);
        if (turn === latest.current) setState({ path, data, error: null, at, old: false });
      },
      // Keep what is on the screen when only the refresh failed, but not when the server says that it is wrong.
      (error: RequestError) => turn === latest.current && setState((before) =>
        ({ ...(before.path === path && !(error.status >= 400 && error.status < 500) ? before : { path, ...NOTHING }), error: error.message })),
    ).finally(() => turn === latest.current && setLoading(false));
  }, [path, token]);

  useEffect(() => {
    if (!path) return;
    let left = false;
    const fresh = async (answer: Answer) => isFresh(path, answer, pacificNow().date, Date.now(), await readSaved());
    const open = async () => {
      const kept = isKept(path) ? await readAnswer<T>(path) : null;
      if (kept && (await fresh(kept))) {
        if (!left) setState({ path, data: kept.data, error: null, at: kept.savedAt, old: false });
        return;
      }
      const saved = fromSaved ? await readSaved() : null;
      const found = saved && fromSaved!.read(saved);
      if (left) return;
      const enough = found && fromSaved!.enough && (await fresh({ data: found, savedAt: saved.savedAt }));
      if (left) return;
      // The answer has the show-ups, which the schedule leaves out.
      if (kept && !(found && isOvertaken(path, kept, saved))) setState({ path, data: kept.data, error: null, at: kept.savedAt, old: true });
      else if (found) setState({ path, data: found, error: null, at: saved.savedAt, old: !enough });
      if (!enough) reload();
    };
    void open();
    const refresh = async (event?: Event) => {
      const { path: on, data, at, old } = shown.current;
      if (document.visibilityState !== 'visible') return;
      // After a failed try, wait a while, unless the connection has just come back.
      if (event?.type !== 'online' && Date.now() - askedAt.current < SHORT - 1000) return;
      if (on === path && data && at && !old && (await fresh({ data, savedAt: at }))) return;
      if (!left) reload();
    };
    const timer = setInterval(refresh, CHECK_MS);
    document.addEventListener('visibilitychange', refresh);
    addEventListener('online', refresh);
    return () => {
      left = true;
      latest.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      removeEventListener('online', refresh);
    };
  }, [reload]);

  const { data, error, at, old } = state.path === path ? state : NOTHING;
  return { data, error, at, /** Set while a copy that may be out of date is shown. */ savedAt: old ? at : null, loading: loading || state.path !== path, reload };
}
