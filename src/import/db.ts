import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client, type ClientBase, type ClientConfig } from 'pg';

// Also right on Netlify, where this code is bundled into netlify/functions, which is as deep as src/import.
const migrations = new URL('../../db/migrations/', import.meta.url);

/** Puts the line breaks back into a certificate. Pasting it into a one-line field turns them into spaces or `\\n`, or drops them. */
export function pemLines(text: string): string {
  const certificates = [...text.replaceAll('\\n', '\n').matchAll(/-----BEGIN CERTIFICATE-----([^-]*)-----END CERTIFICATE-----/g)];
  if (!certificates.length) throw new Error('DATABASE_CA_CERT is not a certificate. It must include the BEGIN and END lines.');
  return certificates.map((m) => `-----BEGIN CERTIFICATE-----\n${m[1]!.replace(/\s+/g, '').replace(/.{64}(?=.)/g, '$&\n')}\n-----END CERTIFICATE-----\n`).join('');
}

/** Connection settings from DATABASE_URL. The address is a secret: it is never printed. */
export async function connectionConfig(env: NodeJS.ProcessEnv = process.env): Promise<ClientConfig> {
  const raw = env.DATABASE_URL?.trim();
  if (!raw) throw new Error('DATABASE_URL is not set. See the README for where to put it.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('DATABASE_URL is not a valid address.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // sslmode in the address would override the settings below, and "require" there does not check who answers.
  url.searchParams.delete('sslmode');
  // Aiven signs its certificates with a private authority, so the client needs that certificate to check the server:
  // as text on a host such as Netlify, or as a file on a computer.
  const ca = (env.DATABASE_CA_CERT ? pemLines(env.DATABASE_CA_CERT) : undefined) ?? (env.DATABASE_CA_FILE ? await readFile(env.DATABASE_CA_FILE, 'utf8') : undefined);
  return {
    connectionString: url.href,
    ssl: local ? false : { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    connectionTimeoutMillis: 15000,
  };
}

export async function connect(env: NodeJS.ProcessEnv = process.env): Promise<Client> {
  const client = new Client(await connectionConfig(env));
  await client.connect();
  return client;
}

/** Applies new files from db/migrations in order, each one all or nothing. Returns the names applied. */
export async function migrate(db: ClientBase): Promise<string[]> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Map((await db.query<{ name: string; sha256: string }>('SELECT name, sha256 FROM schema_migration')).rows.map((r) => [r.name, r.sha256]));
  const applied: string[] = [];
  for (const name of (await readdir(migrations)).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(name, migrations), 'utf8');
    const sha256 = createHash('sha256').update(sql).digest('hex');
    if (done.has(name)) {
      if (done.get(name) !== sha256) throw new Error(`${name} was changed after it was applied. Add a new migration instead.`);
      continue;
    }
    await db.query('BEGIN');
    try {
      await db.query(sql);
      await db.query('INSERT INTO schema_migration (name, sha256) VALUES ($1, $2)', [name, sha256]);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
    applied.push(name);
  }
  return applied;
}
