import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { migrate, readMigrations, FILE_RE } from '../db/migrate.ts';

/** In-memory stand-in for a pg client that tracks schema_migrations and what ran. */
function fakeDb(already: string[] = [], failOn?: string) {
  const log: string[] = [];
  const recorded = new Set(already);
  return {
    log, recorded,
    async query(sql: string, params: unknown[] = []) {
      log.push(sql.split('\n')[0]!.slice(0, 40));
      if (failOn && sql.includes(failOn)) throw new Error('syntax error');
      if (sql.startsWith('SELECT name FROM schema_migrations')) return { rows: [...recorded].map((name) => ({ name })) };
      if (sql.startsWith('INSERT INTO schema_migrations')) recorded.add(String(params[0]));
      return { rows: [] };
    },
  };
}

const ms = [
  { name: '001_a.sql', sql: 'CREATE TABLE a ()' },
  { name: '002_b.sql', sql: 'CREATE TABLE b ()' },
];

describe('migrate', () => {
  it('applies pending migrations in order, each in a transaction, under the lock', async () => {
    const db = fakeDb();
    expect(await migrate(db, ms, () => {})).toEqual(['001_a.sql', '002_b.sql']);
    expect(db.log[0]).toContain('pg_advisory_lock');
    expect(db.log.at(-1)).toContain('pg_advisory_unlock');
    expect(db.log.filter((l) => l === 'BEGIN')).toHaveLength(2);
    expect(db.log.filter((l) => l === 'COMMIT')).toHaveLength(2);
    expect([...db.recorded]).toEqual(['001_a.sql', '002_b.sql']);
  });

  it('skips what is already recorded, and a second run does nothing', async () => {
    const db = fakeDb(['001_a.sql']);
    expect(await migrate(db, ms, () => {})).toEqual(['002_b.sql']);
    expect(await migrate(db, ms, () => {})).toEqual([]);
  });

  it('rolls back and stops at a failing migration, releasing the lock', async () => {
    const db = fakeDb([], 'TABLE b');
    await expect(migrate(db, ms, () => {})).rejects.toThrow('002_b.sql failed: syntax error');
    expect(db.recorded.has('001_a.sql')).toBe(true);
    expect(db.recorded.has('002_b.sql')).toBe(false);
    expect(db.log).toContain('ROLLBACK');
    expect(db.log.at(-1)).toContain('pg_advisory_unlock');
  });
});

describe('readMigrations', () => {
  it('reads files sorted, and rejects badly named or duplicate-numbered ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(join(dir, '002_b.sql'), 'select 2');
    writeFileSync(join(dir, '001_a.sql'), 'select 1');
    expect(readMigrations(dir).map((m) => m.name)).toEqual(['001_a.sql', '002_b.sql']);
    writeFileSync(join(dir, 'oops.sql'), 'x');
    expect(() => readMigrations(dir)).toThrow('named like');
    const dup = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(join(dup, '001_a.sql'), 'x');
    writeFileSync(join(dup, '001_b.sql'), 'x');
    expect(() => readMigrations(dup)).toThrow('share the number 001');
  });

  it('the real migrations folder is valid', () => {
    const real = join(import.meta.dirname, '..', '..', 'migrations');
    expect(readdirSync(real).every((f) => FILE_RE.test(f))).toBe(true);
    expect(readMigrations(real).length).toBeGreaterThan(0);
  });
});
