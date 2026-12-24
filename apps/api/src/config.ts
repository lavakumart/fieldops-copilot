/** Settings from the environment or apps/api/.env. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile); // does not override existing variables

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is missing. Add it to apps/api/.env (see .env.example).`);
  return value;
}

export const databaseUrl = () => required('DATABASE_URL');

export function jwtSecret(): string {
  const secret = required('JWT_SECRET');
  if (secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  return secret;
}

export const aiServiceUrl = () => process.env.AI_SERVICE_URL?.trim() || 'http://127.0.0.1:8000';
