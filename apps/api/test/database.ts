import pg from 'pg';
import { databaseUrl } from '../src/config.ts';

const adminUrl = databaseUrl(); // read once: tests change DATABASE_URL later

/** Runs a query on its own connection. */
export async function query(url: string, sql: string, values?: unknown[]) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql, values)).rows;
  } finally {
    await client.end();
  }
}

/** Creates an empty database next to the real one, so tests never touch real data. */
export async function createTestDatabase(name: `fieldops_test_${string}`): Promise<string> {
  await dropTestDatabase(name);
  await query(adminUrl, `CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.href;
}

export async function dropTestDatabase(name: `fieldops_test_${string}`) {
  await query(adminUrl, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
}
