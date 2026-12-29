/**
 * Applies the SQL files in backend/migrations/ (001_name.sql, 002_…) that haven't run yet.
 *
 * Runs as the Heroku release phase, i.e. after a build and before the new version takes traffic:
 * if a migration fails the release is aborted and the old version keeps serving. Each file runs in
 * its own transaction and is recorded in `schema_migrations`; a Postgres advisory lock keeps two
 * concurrent runs from racing. Without DATABASE_URL it warns and does nothing, so deploys keep working.
 *
 *   npm run db:migrate           (uses DATABASE_URL from the environment / .env)
 *
 * Migrations are append-only: never edit one that has been merged, add a new file.
 */
import { readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

/** The slice of a pg client the runner uses (so tests can fake it). */
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export const FILE_RE = /^(\d{3,})_[a-z0-9_]+\.sql$/;
const LOCK_ID = 727_001; // arbitrary, just has to be the same for every runner

export interface Migration {
  name: string;
  sql: string;
}

export function readMigrations(dir: string): Migration[] {
  const names = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const bad = names.filter((f) => !FILE_RE.test(f));
  if (bad.length) throw new Error(`Migration files must be named like 001_add_thing.sql: ${bad.join(', ')}`);
  const seen = new Set<string>();
  for (const n of names) {
    const num = n.split('_')[0]!;
    if (seen.has(num)) throw new Error(`Two migrations share the number ${num}`);
    seen.add(num);
  }
  return names.map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
}

/** Applies pending migrations in order; returns the names it applied. */
export async function migrate(db: Db, migrations: Migration[], log: (msg: string) => void = console.log): Promise<string[]> {
  await db.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
  try {
    await db.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())'
    );
    const done = new Set((await db.query('SELECT name FROM schema_migrations')).rows.map((r) => String(r.name)));
    const applied: string[] = [];
    for (const m of migrations) {
      if (done.has(m.name)) continue;
      log(`Applying ${m.name}`);
      await db.query('BEGIN');
      try {
        await db.query(m.sql);
        await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [m.name]);
        await db.query('COMMIT');
      } catch (err) {
        await db.query('ROLLBACK');
        throw new Error(`Migration ${m.name} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      applied.push(m.name);
    }
    log(applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.');
    return applied;
  } finally {
    await db.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
  }
}

// ── CLI ──────────────────────────────────────────────────────────────────────
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await import('dotenv/config');
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn('⚠️  DATABASE_URL is not set — skipping database migrations.');
    process.exit(0);
  }
  // Local Postgres (CI, dev) has no TLS. Anything else is verified against Supabase's CA certificate
  // (Project Settings → Database → SSL Configuration), which isn't in the system trust store.
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const ca = process.env.DATABASE_CA_CERT;
  if (!local && !ca) {
    console.warn('⚠️  DATABASE_CA_CERT is not set — skipping database migrations (see SETUP.md).');
    process.exit(0);
  }
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url, ssl: local ? false : { ca } });
  try {
    await client.connect();
    await migrate(client, readMigrations(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations')));
  } catch (err) {
    console.error('❌', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}
