import { Controller, Get, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { migrate } from '../scripts/migrate.ts';
import { seed, USERS } from '../scripts/seed.ts';
import { AppModule } from '../src/app.module.js';
import { Roles } from '../src/auth/auth.guard.js';
import { createTestDatabase, dropTestDatabase, query } from './database.ts';

// Stand-ins until the real work-order routes exist. The guard is the real one.
@Controller('test')
class TestController {
  @Get('signed-in')
  signedIn() {
    return 'ok';
  }

  @Roles('supervisor')
  @Get('supervisor')
  supervisor() {
    return 'ok';
  }
}

const DB = 'fieldops_test_auth';
const [technician, supervisor] = USERS;
let app: INestApplication;

const login = (body: object) => request(app.getHttpServer()).post('/auth/login').send(body);
const get = (path: string, token?: string) => {
  const call = request(app.getHttpServer()).get(path);
  return token ? call.set('Authorization', `Bearer ${token}`) : call;
};
const tokenFor = async ({ email, password }: { email: string; password: string }) =>
  (await login({ email, password }).expect(200)).body.accessToken as string;

beforeAll(async () => {
  const url = await createTestDatabase(DB);
  await migrate(url);
  await seed(url);
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
  const module = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [TestController],
  }).compile();
  app = module.createNestApplication();
  await app.init();
}, 30_000);

afterAll(async () => {
  await app?.close();
  await dropTestDatabase(DB);
});

test('a valid login returns a token that works', async () => {
  await get('/test/signed-in', await tokenFor(technician)).expect(200);
});

test('the email is not case sensitive', async () => {
  await login({ email: technician.email.toUpperCase(), password: technician.password }).expect(200);
});

test('a wrong password and an unknown email get the same refusal', async () => {
  const wrong = await login({ email: technician.email, password: 'wrong' }).expect(401);
  const unknown = await login({ email: 'nobody@fieldops.example', password: 'wrong' }).expect(401);
  expect(wrong.body).toEqual(unknown.body);
  expect(wrong.body.accessToken).toBeUndefined();
});

test('after five wrong passwords even the right one has to wait, and a success starts the count again', async () => {
  const { email, password } = supervisor;
  const wrong = () => login({ email, password: 'wrong' }).then((response) => response.status);
  for (let i = 0; i < 4; i++) expect(await wrong()).toBe(401);
  await login({ email, password }).expect(200);
  // At the same moment, and written differently: only five get as far as the password.
  const statuses = await Promise.all([wrong(), wrong(), wrong(), wrong(), wrong(), wrong(), wrong()]);
  expect(statuses.sort()).toEqual([401, 401, 401, 401, 401, 429, 429]);
  const refused = await login({ email: email.toUpperCase(), password }).expect(429);
  expect(refused.body.message).toBe('Too many sign-in attempts. Try again in 15 minutes.');
  await login({ email: technician.email, password: technician.password }).expect(200); // others are not affected
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 15 * 60_000);
  try {
    await login({ email, password }).expect(200);
  } finally {
    clock.mockRestore();
  }
});

test('an unknown email is limited in the same way', async () => {
  const attempt = () => login({ email: 'guess@fieldops.example', password: 'wrong' });
  for (let i = 0; i < 5; i++) await attempt().expect(401);
  await attempt().expect(429);
}, 15_000);

test('a malformed login is rejected', async () => {
  await login({ email: technician.email }).expect(400);
  await login({ email: { a: 1 }, password: 'x' }).expect(400);
});

test('a technician is refused on a supervisor route and a supervisor is allowed', async () => {
  await get('/test/supervisor', await tokenFor(technician)).expect(403);
  await get('/test/supervisor', await tokenFor(supervisor)).expect(200);
});

test('missing, forged and expired tokens are refused', async () => {
  const payload = { sub: '1', role: 'supervisor' };
  const forged = new JwtService({ secret: 'another-secret' }).sign(payload);
  const expired = app.get(JwtService, { strict: false }).sign(payload, { expiresIn: -1 });
  for (const token of [undefined, 'nonsense', forged, expired]) {
    await get('/test/supervisor', token).expect(401);
  }
});

test('the health check needs no token and fails while the tables are missing', async () => {
  await get('/health').expect(200, { status: 'ok' });
  const url = process.env.DATABASE_URL!;
  await query(url, 'ALTER TABLE work_orders RENAME TO away');
  try {
    await get('/health').expect(503);
  } finally {
    await query(url, 'ALTER TABLE away RENAME TO work_orders');
  }
});
