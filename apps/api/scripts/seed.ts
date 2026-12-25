/** Adds made-up users and equipment, and the AI service's database password, for local use. Safe to run again. Run: npm run db:seed */
import { hash } from 'bcryptjs';
import pg from 'pg';
import { databaseUrl } from '../src/config.ts';

// These passwords are public. seed() refuses any database that is not on this computer.
export const USERS: { email: string; password: string; role: 'technician' | 'supervisor' }[] = [
  { email: 'technician@fieldops.example', password: 'local-technician', role: 'technician' },
  { email: 'supervisor@fieldops.example', password: 'local-supervisor', role: 'supervisor' },
];

/** The AI service's database password, public as in .env.example. */
export const LOCAL_AI_PASSWORD = 'local-ai';

const EQUIPMENT = [
  { tag: 'P-101', type: 'Centrifugal pump', location: 'Pump house A' },
  { tag: 'P-102', type: 'Centrifugal pump', location: 'Pump house A' },
  { tag: 'C-201', type: 'Gas compressor', location: 'Compressor station 1' },
  { tag: 'V-301', type: 'Separator', location: 'Processing area' },
];

export async function addEquipment(client: pg.Client): Promise<void> {
  for (const { tag, type, location } of EQUIPMENT) {
    await client.query(
      `INSERT INTO equipment (tag, type, location) VALUES ($1, $2, $3)
       ON CONFLICT (tag) DO NOTHING`,
      [tag, type, location],
    );
  }
}

function requireLocal(url: string) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('Seed data is for a local database only.');
  }
}

/** Lets fieldops_ai log in. Kept out of seed(): the role is shared with the test databases. */
export async function allowAiLogin(url: string): Promise<void> {
  requireLocal(url);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`ALTER ROLE fieldops_ai LOGIN PASSWORD '${LOCAL_AI_PASSWORD}'`);
  } finally {
    await client.end();
  }
}

export async function seed(url: string): Promise<void> {
  requireLocal(url);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    for (const { email, password, role } of USERS) {
      await client.query(
        `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO NOTHING`,
        [email, await hash(password, 12), role],
      );
    }
    await addEquipment(client);
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  await seed(databaseUrl());
  await allowAiLogin(databaseUrl());
  console.log(`Seeded ${USERS.length} users and ${EQUIPMENT.length} equipment items.`);
}
