import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError } from './http.ts';

export type Session = { role: 'driver'; driverId: string } | { role: 'coordinator' };

const LIFETIME_S = { driver: 30 * 86400, coordinator: 12 * 3600 };

function secret(name: 'TOKEN_SECRET' | 'COORDINATOR_PASSWORD', minimum: number): string {
  const value = process.env[name];
  if (!value || value.length < minimum) {
    console.error(`${name} is missing or shorter than ${minimum} characters`);
    throw new ApiError(503, 'The server is not set up yet.');
  }
  return value;
}

export function keyedHash(purpose: string, text: string): Buffer {
  return createHmac('sha256', secret('TOKEN_SECRET', 32)).update(`${purpose}\0${text}`).digest();
}

export function issueToken(session: Session, now = Date.now()): { token: string; expiresAt: string } {
  const exp = Math.floor(now / 1000) + LIFETIME_S[session.role];
  const body = Buffer.from(JSON.stringify({ ...session, exp })).toString('base64url');
  return { token: `${body}.${keyedHash('token', body).toString('base64url')}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function readToken(token: string, now = Date.now()): Session | null {
  const [body, signature, ...rest] = token.split('.');
  if (!body || !signature || rest.length) return null;
  const given = Buffer.from(signature, 'base64url');
  const expected = keyedHash('token', body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const { exp, ...session } = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session & { exp: number };
  return exp * 1000 > now ? session : null;
}

/** The session of a request. A coordinator can see everything a driver can, but not the other way round. */
export function requireSession(request: Request): Session {
  const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  const session = token ? readToken(token) : null;
  if (!session) throw new ApiError(401, 'Please log in again.');
  return session;
}

export function requireCoordinator(request: Request): void {
  if (requireSession(request).role !== 'coordinator') throw new ApiError(403, 'Only a coordinator can do this.');
}

export function isCoordinatorPassword(given: string): boolean {
  const hash = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(hash(given), hash(secret('COORDINATOR_PASSWORD', 16)));
}
