/** Makes infra/compose/.env from .env.example with random passwords. Never replaces an existing file. */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = (name) => new URL(name, import.meta.url);
const text = readFileSync(file('.env.example'), 'utf8').replace(
  /^(\w+(?:PASSWORD|SECRET))=$/gm,
  (_, name) => `${name}=${randomBytes(name === 'JWT_SECRET' ? 32 : 12).toString('hex')}`,
);
try {
  writeFileSync(file('.env'), text, { flag: 'wx' });
  console.log('Made infra/compose/.env. Now add your Gemini key to it.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('infra/compose/.env already exists. Nothing changed.');
}
