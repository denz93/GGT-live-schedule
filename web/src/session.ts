import { useCallback, useEffect, useRef, useState } from 'react';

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
  if (response.ok && answer) return answer;
  if (response.status === 401 && token) onExpired.run();
  throw new RequestError(response.status, answer?.error ?? (response.status === 429 ? 'Too many tries. Wait a few minutes.' : 'The server did not answer properly. Try again in a minute.'));
}

const REFRESH_MS = 5 * 60_000;

/** Reads from the API, and again every few minutes and when the person comes back to the page. */
export function useData<T>(path: string | null, token: string): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);
  const readAt = useRef(0);

  const reload = useCallback(() => {
    if (!path) return;
    const turn = ++latest.current;
    readAt.current = Date.now();
    setLoading(true);
    request<T>(path, token).then(
      (data) => turn === latest.current && setState({ path, data, error: null }),
      // Keep what is on the screen when only the refresh failed.
      (error: Error) => turn === latest.current && setState((old) => ({ path, data: old.path === path ? old.data : null, error: error.message })),
    ).finally(() => turn === latest.current && setLoading(false));
  }, [path, token]);

  useEffect(() => {
    reload();
    const refresh = () => document.visibilityState === 'visible' && Date.now() - readAt.current > REFRESH_MS - 1000 && reload();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      latest.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reload]);

  const current = state.path === path;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: loading || !current, reload };
}
