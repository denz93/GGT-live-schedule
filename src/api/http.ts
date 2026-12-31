/** An answer for the caller. The message is shown to the person using the site. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Handler = (request: Request, url: URL) => Promise<unknown>;

const DEFAULT_ORIGIN = 'https://denz93.github.io';

function corsHeaders(request: Request): Record<string, string> {
  const allowed = (process.env.ALLOWED_ORIGINS || DEFAULT_ORIGIN).split(',').map((o) => o.trim());
  const origin = request.headers.get('origin');
  return {
    vary: 'Origin',
    ...(origin && allowed.includes(origin) ? { 'access-control-allow-origin': origin } : {}),
  };
}

/**
 * Answers a request from a table of routes such as `GET /api/day`. Every answer carries the CORS headers, errors
 * included, because the browser hides an answer without them.
 */
export async function serve(request: Request, routes: Record<string, Handler>): Promise<Response> {
  const headers = { ...corsHeaders(request), 'cache-control': 'no-store' };
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-max-age': '86400',
      },
    });
  }
  try {
    const handler = routes[`${request.method} ${url.pathname.replace(/\/$/, '')}`];
    if (!handler) throw new ApiError(404, 'Not found.');
    return Response.json(await handler(request, url), { headers });
  } catch (error) {
    if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status, headers });
    const code = (error as { code?: unknown }).code;
    // A table, function or column is missing: the database is there but was not set up, or not since the last update.
    if (code === '42P01' || code === '42883' || code === '42703') {
      return Response.json({ error: 'The database is not set up yet. The coordinator can do that on the upload page.' }, { status: 503, headers });
    }
    // Only the kind of failure goes to the log: messages can hold names or the database address.
    console.error('Request failed', url.pathname, error instanceof Error ? error.name : typeof error, code ?? '');
    return Response.json({ error: 'Something went wrong on the server. Try again in a minute.' }, { status: 500, headers });
  }
}

export async function readJson(request: Request, limit = 1_000_000): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > limit) throw new ApiError(413, 'Too much data.');
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Answered below.
  }
  throw new ApiError(400, 'The request is not valid JSON.');
}

/** A date from the address, such as `?date=2027-01-10`. */
export function dateParam(url: URL, name: string): string {
  const value = url.searchParams.get(name) ?? '';
  if (!isIsoDate(value)) throw new ApiError(400, `${name} must be a date such as 2027-01-10.`);
  return value;
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
