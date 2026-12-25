import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrate } from '../scripts/migrate.ts';
import { seed } from '../scripts/seed.ts';
import { createTestDatabase, dropTestDatabase, query } from './database.ts';

const DB = 'fieldops_test_migrations';
const CHUNKS = 'SELECT id, file_name, page, content, embedding::text FROM chunks ORDER BY id';
let url: string;
let before: unknown[];

beforeAll(async () => {
  url = await createTestDatabase(DB);
  // The table as ingest.py created it before migrations existed.
  await query(url, `CREATE EXTENSION vector;
    CREATE TABLE chunks (id bigserial PRIMARY KEY, file_name text, page int,
      content text, embedding vector(1536));
    INSERT INTO chunks (file_name, page, content, embedding)
    SELECT file, page, 'text ' || page, array_fill(page, ARRAY[1536])::vector
    FROM unnest(ARRAY['a.pdf', 'b.pdf']) AS file, generate_series(1, 3) AS page`);
  before = await query(url, CHUNKS);
  await migrate(url);
  await seed(url);
}, 30_000);

afterAll(() => dropTestDatabase(DB));

test('existing chunks are linked to documents and otherwise unchanged', async () => {
  expect(before).toHaveLength(6);
  expect(await query(url, CHUNKS)).toEqual(before);
  expect(
    await query(url, `SELECT d.file_name, d.status, count(*)::int FROM chunks c
      JOIN documents d ON d.id = c.document_id AND d.file_name = c.file_name
      GROUP BY 1, 2 ORDER BY 1`),
  ).toEqual([
    { file_name: 'a.pdf', status: 'ready', count: 3 },
    { file_name: 'b.pdf', status: 'ready', count: 3 },
  ]);
});

test('migrations and seed can run again', async () => {
  expect(await migrate(url)).toEqual([]);
  await seed(url);
  expect(await query(url, "SELECT count(*)::int FROM equipment WHERE tag = 'P-101'")).toEqual([{ count: 1 }]);
  expect(await query(url, 'SELECT count(*)::int FROM users')).toEqual([{ count: 2 }]);
});

test('the database refuses an approved work order without an approver', async () => {
  const insert = `INSERT INTO work_orders (equipment_id, task, status, created_by, approved_by, approved_at)
    SELECT e.id, 'Check seal', 'approved', t.id, $1::bigint, now()
    FROM equipment e, users t WHERE e.tag = 'P-101' AND t.role = 'technician'`;
  await expect(query(url, insert, [null])).rejects.toThrow('work_orders_approval_recorded');
  const [supervisor] = await query(url, "SELECT id FROM users WHERE role = 'supervisor'");
  await query(url, insert, [supervisor.id]);
});

test('seed refuses a database on another computer', async () => {
  await expect(seed('postgresql://user@db.example.com/fieldops')).rejects.toThrow('local database only');
});

test('a typed part number matches the printed one, and new chunks get their words', async () => {
  await query(url, `INSERT INTO chunks (document_id, file_name, page, content)
    SELECT id, file_name, 9, 'Slide seal head (3–402–0) over sleeve' FROM documents WHERE file_name = 'a.pdf'`);
  const find = `SELECT page FROM chunks, unnest(words) w
    WHERE w.lexeme = ANY (tsvector_to_array(search_words($1)))`;
  expect(await query(url, find, ['3-402-0'])).toEqual([{ page: 9 }]);
  expect(await query(url, find, ['3-402-9'])).toEqual([]);
});

test('a manual table is searchable and goes away with its document', async () => {
  await query(url, `INSERT INTO documents (file_name, status) VALUES ('t.pdf', 'ready')`);
  await query(url, `INSERT INTO manual_extracts (document_id, kind, page, content)
    SELECT id, 'table', 3, '3–402–0* | Mechanical seal head | - | 2' FROM documents WHERE file_name = 't.pdf'`);
  expect(await query(url, `SELECT page FROM manual_extracts WHERE words @@ '3x402x0'::tsquery`)).toEqual([{ page: 3 }]);
  await query(url, `DELETE FROM documents WHERE file_name = 't.pdf'`);
  expect(await query(url, 'SELECT id FROM manual_extracts')).toEqual([]);
});
