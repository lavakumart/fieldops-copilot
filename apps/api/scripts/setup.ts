/**
 * Prepares the database when the app runs in containers: migrations, passwords, users and equipment.
 * All passwords come from the environment, and the public ones from db:seed are refused.
 * Safe to run again: it then sets the passwords to the current values. Run: node scripts/setup.ts
 */
import { hash } from 'bcryptjs';
import pg from 'pg';
import { databaseUrl } from '../src/config.ts';
import { migrate } from './migrate.ts';
import { addEquipment, LOCAL_AI_PASSWORD, USERS } from './seed.ts';

const PUBLIC = ['localdev', LOCAL_AI_PASSWORD, ...USERS.map((user) => user.password)];

export type Passwords = { database: string; ai: string; technician: string; supervisor: string };

export function readPasswords(env: NodeJS.ProcessEnv, url: string): Passwords {
  const passwords = {
    database: decodeURIComponent(new URL(url).password),
    ai: env.AI_DB_PASSWORD ?? '',
    technician: env.TECHNICIAN_PASSWORD ?? '',
    supervisor: env.SUPERVISOR_PASSWORD ?? '',
  };
  for (const [name, password] of Object.entries(passwords)) {
    if (PUBLIC.includes(password)) throw new Error(`The ${name} password is a public one from this repository.`);
    // bcrypt ignores anything after 72 bytes.
    if (password.length < 12 || Buffer.byteLength(password) > 72) {
      throw new Error(`The ${name} password must have 12 to 72 characters.`);
    }
  }
  if (new Set(Object.values(passwords)).size < 4) throw new Error('Use a different password for each login.');
  return passwords;
}

/** Users and equipment. The database role is left to allowAiLogin(): it belongs to the whole server. */
export async function addLogins(url: string, passwords: Passwords): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    for (const { email, role } of USERS) {
      await client.query(
        `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash`,
        [email, await hash(passwords[role], 12), role],
      );
    }
    await addEquipment(client);
  } finally {
    await client.end();
  }
}

async function allowAiLogin(url: string, password: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`ALTER ROLE fieldops_ai LOGIN PASSWORD ${client.escapeLiteral(password)}`);
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const url = databaseUrl();
  const passwords = readPasswords(process.env, url); // before anything changes
  const applied = await migrate(url);
  await addLogins(url, passwords);
  await allowAiLogin(url, passwords.ai);
  console.log(`Database ready. Migrations applied: ${applied.join(', ') || 'none'}.`);
}
