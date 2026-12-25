import { compare } from 'bcryptjs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrate } from '../scripts/migrate.ts';
import { seed } from '../scripts/seed.ts';
import { addLogins, readPasswords } from '../scripts/setup.ts';
import { createTestDatabase, dropTestDatabase, query } from './database.ts';

const DB = 'fieldops_test_setup';
const URL_OK = 'postgresql://postgres:database-secret@db:5432/fieldops';
const ENV = {
  AI_DB_PASSWORD: 'ai-service-secret',
  TECHNICIAN_PASSWORD: 'technician-secret',
  SUPERVISOR_PASSWORD: 'supervisor-secret',
};
let url: string;

beforeAll(async () => {
  url = await createTestDatabase(DB);
  await migrate(url);
}, 30_000);

afterAll(() => dropTestDatabase(DB));

test('missing, short, repeated and public passwords are refused', () => {
  expect(readPasswords(ENV, URL_OK).database).toBe('database-secret');
  expect(() => readPasswords({ ...ENV, AI_DB_PASSWORD: undefined }, URL_OK)).toThrow('ai password must have');
  expect(() => readPasswords({ ...ENV, AI_DB_PASSWORD: 'local-ai' }, URL_OK)).toThrow('public');
  expect(() => readPasswords({ ...ENV, SUPERVISOR_PASSWORD: 'local-supervisor' }, URL_OK)).toThrow('public');
  expect(() => readPasswords(ENV, 'postgresql://postgres:localdev@db/fieldops')).toThrow('public');
  expect(() => readPasswords({ ...ENV, SUPERVISOR_PASSWORD: ENV.TECHNICIAN_PASSWORD }, URL_OK)).toThrow('different');
});

test('the passwords replace the public ones in a copied database', async () => {
  await seed(url);
  await addLogins(url, readPasswords(ENV, URL_OK));
  await addLogins(url, readPasswords(ENV, URL_OK)); // safe to run again
  const users = await query(url, 'SELECT role, password_hash FROM users ORDER BY role');
  expect(users.map((user) => user.role)).toEqual(['supervisor', 'technician']);
  expect(await compare('supervisor-secret', users[0].password_hash)).toBe(true);
  expect(await compare('technician-secret', users[1].password_hash)).toBe(true);
  expect(await compare('local-technician', users[1].password_hash)).toBe(false);
  expect(await query(url, 'SELECT count(*)::int FROM equipment')).toEqual([{ count: 4 }]);
}, 15_000);
