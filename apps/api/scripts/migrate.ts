/** Applies new files in migrations/, in name order. Run: npm run db:migrate */
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { databaseUrl } from '../src/config.ts';

const DIR = new URL('../migrations/', import.meta.url);

export async function migrate(url: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // One transaction: if any file fails, the database stays as it was.
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('fieldops-migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((row) => row.name));
    const files = (await readdir(DIR)).filter((name) => name.endsWith('.sql')).sort();
    const pending = files.filter((name) => !applied.has(name));
    for (const name of pending) {
      await client.query(await readFile(new URL(name, DIR), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    }
    await client.query('COMMIT');
    return pending;
  } finally {
    await client.end(); // an open transaction is rolled back
  }
}

if (import.meta.main) {
  const applied = await migrate(databaseUrl());
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Nothing to apply.');
}
