import pg, { type Pool, type PoolClient } from 'pg';
import { connectionConfig } from '../import/db.ts';
import { ApiError } from './http.ts';

/** After a pause the host may have frozen this process and the database may have hung up, so start afresh. */
const STALE_MS = 20_000;

let pool: Pool | null = null;
let lastUsed = 0;

/** Lends a database connection to `work`. Keeps very few open, because every copy of a function has its own. */
export async function withDb<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
  if (pool && Date.now() - lastUsed > STALE_MS && pool.idleCount === pool.totalCount) await closePool();
  if (!pool) {
    pool = new pg.Pool({ ...(await connectionConfig()), max: 2, idleTimeoutMillis: 10_000, allowExitOnIdle: true });
    // A connection that breaks while idle must not end the process.
    pool.on('error', () => {});
  }
  lastUsed = Date.now();
  const db = await pool.connect();
  let broken = true;
  try {
    const result = await work(db);
    broken = false;
    return result;
  } catch (error) {
    // The connection still works after an error of our own or one that PostgreSQL answered with.
    broken = !(error instanceof ApiError || error instanceof pg.DatabaseError);
    throw error;
  } finally {
    lastUsed = Date.now();
    db.release(broken);
  }
}

export async function closePool(): Promise<void> {
  const old = pool;
  pool = null;
  // Not awaited: a connection that is already dead can take minutes to say so.
  void old?.end().catch(() => {});
}
