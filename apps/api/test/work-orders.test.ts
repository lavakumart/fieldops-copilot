import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrate } from '../scripts/migrate.ts';
import { seed } from '../scripts/seed.ts';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { quoted } from '../src/work-orders/citations.js';
import { createTestDatabase, dropTestDatabase, query } from './database.ts';

const DB = 'fieldops_test_work_orders';
const TEXT = 'Check coupling alignment – realign if required. Tighten the foundation bolts. Replace worn bearings.';
const DRAFT = {
  equipment: 'P-101',
  task: 'Check alignment and foundation bolts',
  priority: 'high',
  rationale: 'Vibration was reported. [1]',
  citations: [{ file: 'pump.pdf', page: 29, quote: 'Check coupling alignment - realign if required' }],
};
type Name = 'technician' | 'technician2' | 'supervisor' | 'supervisor2';

let app: INestApplication;
let url: string;
const ids = {} as Record<Name, string>;

const tokenFor = (name: Name, role = name.replace('2', '')) =>
  app.get(JwtService, { strict: false }).sign({ sub: ids[name], role });
const call = (method: 'get' | 'post' | 'patch', path: string, token: string, body?: object) =>
  request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`).send(body);
const as = (name: Name) => ({
  get: (path: string) => call('get', path, tokenFor(name)),
  post: (path: string, body: object) => call('post', path, tokenFor(name), body),
  patch: (path: string, body: object) => call('patch', path, tokenFor(name), body),
});

async function draft() {
  const { body } = await as('technician').post('/work-orders', DRAFT).expect(201);
  return { id: body.id as string, path: `/work-orders/${body.id}` };
}
async function submitted() {
  const order = await draft();
  await as('technician').post(`${order.path}/submit`, { version: 1 }).expect(200);
  return order; // now at version 2
}
const statusOf = async (id: string) =>
  (await query(url, 'SELECT status, version FROM work_orders WHERE id = $1', [id]))[0];

beforeAll(async () => {
  url = await createTestDatabase(DB);
  await migrate(url);
  await seed(url);
  await query(url, `INSERT INTO users (email, password_hash, role) VALUES
    ('technician2@fieldops.example', '-', 'technician'), ('supervisor2@fieldops.example', '-', 'supervisor')`);
  for (const { id, email } of await query(url, 'SELECT id, email FROM users')) ids[email.split('@')[0] as Name] = id;
  await query(url, `INSERT INTO documents (file_name, status) VALUES ('pump.pdf', 'ready')`);
  await query(url, `INSERT INTO chunks (document_id, file_name, page, content)
    SELECT id, file_name, 29, $1 FROM documents`, [TEXT]);
  await query(url, `INSERT INTO manual_extracts (document_id, kind, page, content)
    SELECT id, 'table', 30, 'Bolt M12 | Torque 80 Nm | 4' FROM documents`);
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = module.createNestApplication({ logger: false });
  await app.init();
}, 30_000);

afterAll(async () => {
  await app?.close();
  await dropTestDatabase(DB);
});

test('draft, submit and approve, with who and when recorded', async () => {
  const { id, path } = await submitted();
  const { body } = await as('supervisor').post(`${path}/approve`, { version: 2 }).expect(200);
  expect(body).toMatchObject({
    id, status: 'approved', version: 3, priority: 'high', rationale: DRAFT.rationale,
    equipment: { tag: 'P-101' }, createdBy: 'technician@fieldops.example', approvedBy: 'supervisor@fieldops.example',
    citations: [{ number: 1, ...DRAFT.citations[0] }],
  });
  expect(Date.parse(body.approvedAt)).toBeGreaterThan(Date.now() - 60_000);
  expect(body.history.map((h: { action: string; role: string; version: number }) => [h.version, h.action, h.role])).toEqual([
    [1, 'created', 'technician'], [2, 'submitted', 'technician'], [3, 'approved', 'supervisor'],
  ]);
});

test('a technician cannot approve or reject', async () => {
  const { id, path } = await submitted();
  await as('technician').post(`${path}/approve`, { version: 2 }).expect(403);
  await as('technician').post(`${path}/reject`, { version: 2, reason: 'no' }).expect(403);
  expect(await statusOf(id)).toEqual({ status: 'pending_approval', version: 2 });
});

test('a token with an old role does not work: the database decides', async () => {
  const { id, path } = await submitted();
  await call('post', `${path}/approve`, tokenFor('technician2', 'supervisor'), { version: 2 }).expect(403);
  await call('post', '/work-orders', tokenFor('supervisor2', 'technician'), DRAFT).expect(403);
  // A technician whose token says supervisor does not see other people's work orders either.
  await call('get', path, tokenFor('technician2', 'supervisor')).expect(404);
  expect(await statusOf(id)).toEqual({ status: 'pending_approval', version: 2 });
});

test('nobody decides on their own work order, even after becoming a supervisor', async () => {
  const { path } = await submitted();
  await query(url, "UPDATE users SET role = 'supervisor' WHERE id = $1", [ids.technician]);
  try {
    await call('post', `${path}/approve`, tokenFor('technician', 'supervisor'), { version: 2 }).expect(403);
  } finally {
    await query(url, "UPDATE users SET role = 'technician' WHERE id = $1", [ids.technician]);
  }
});

test('a draft must be submitted before it can be approved', async () => {
  const { id, path } = await draft();
  await as('supervisor').post(`${path}/approve`, { version: 1 }).expect(404); // not visible yet
  expect(await statusOf(id)).toEqual({ status: 'draft', version: 1 });
});

test('a rejection needs a reason; the technician then revises and submits again', async () => {
  const { path } = await submitted();
  await as('supervisor').post(`${path}/reject`, { version: 2 }).expect(400);
  await as('supervisor').post(`${path}/reject`, { version: 2, reason: '  ' }).expect(400);
  await as('supervisor').post(`${path}/reject`, { version: 2, reason: 'Add the bearings' }).expect(200);
  await as('supervisor').post(`${path}/approve`, { version: 3 }).expect(409);
  await as('supervisor').patch(path, { version: 3, task: 'x' }).expect(403);
  await as('technician').patch(path, { version: 3, task: 'Check bearings too' }).expect(200);
  await as('technician').post(`${path}/submit`, { version: 4 }).expect(200);
  const { body } = await as('supervisor').post(`${path}/approve`, { version: 5 }).expect(200);
  expect(body.task).toBe('Check bearings too');
  expect(body.history).toHaveLength(6);
  expect(body.history[2]).toMatchObject({ action: 'rejected', reason: 'Add the bearings', task: DRAFT.task });
});

test('an approval of an outdated version is refused', async () => {
  const { id, path } = await submitted();
  await as('supervisor2').patch(path, { version: 2, priority: 'low', equipment: 'P-102' }).expect(200);
  await as('supervisor').post(`${path}/approve`, { version: 2 }).expect(409);
  expect(await statusOf(id)).toEqual({ status: 'pending_approval', version: 3 });
});

test('of two decisions at the same moment only one counts', async () => {
  const { id, path } = await submitted();
  const results = await Promise.all([
    as('supervisor').post(`${path}/approve`, { version: 2 }),
    as('supervisor2').post(`${path}/reject`, { version: 2, reason: 'Not needed' }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await statusOf(id)).version).toBe(3);
});

test('an approved work order is final', async () => {
  const { id, path } = await submitted();
  await as('supervisor').post(`${path}/approve`, { version: 2 }).expect(200);
  await as('supervisor').patch(path, { version: 3, task: 'x' }).expect(409);
  await as('technician').patch(path, { version: 3, task: 'x' }).expect(409);
  await as('technician').post(`${path}/submit`, { version: 3 }).expect(409);
  await as('supervisor').post(`${path}/reject`, { version: 3, reason: 'x' }).expect(409);
  expect(await statusOf(id)).toEqual({ status: 'approved', version: 3 });
});

test('a technician cannot change an order that waits for approval', async () => {
  const { path } = await submitted();
  await as('technician').patch(path, { version: 2, task: 'x' }).expect(409);
  await as('technician').post(`${path}/submit`, { version: 2 }).expect(409);
});

test('technicians see their own orders; supervisors see submitted ones', async () => {
  const hidden = await draft();
  const shown = await submitted();
  const list = async (name: Name) =>
    (await as(name).get('/work-orders').expect(200)).body.map((w: { id: string }) => w.id);
  expect(await list('technician')).toEqual(expect.arrayContaining([hidden.id, shown.id]));
  expect(await list('technician2')).toEqual([]);
  expect(await list('supervisor')).toContain(shown.id);
  expect(await list('supervisor')).not.toContain(hidden.id);
  await as('technician2').get(shown.path).expect(404);
  await as('technician2').patch(hidden.path, { version: 1, task: 'x' }).expect(404);
  await as('technician2').post(`${hidden.path}/submit`, { version: 1 }).expect(404);
  for (const id of ['abc', '0', '9'.repeat(30)]) await as('supervisor').get(`/work-orders/${id}`).expect(404);
});

test('a draft needs known equipment and a quote that is in the manual', async () => {
  const create = (change: object) => as('technician').post('/work-orders', { ...DRAFT, ...change });
  const source = (change: object) => ({ citations: [{ ...DRAFT.citations[0], ...change }] });
  await create(source({ page: 30, quote: 'Bolt M12 | Torque 80 Nm | 4' })).expect(201); // from a table
  for (const change of [
    { citations: [] }, { citations: undefined }, { citations: [null] }, { equipment: 'X-1' }, { task: ' ' },
    { priority: 'urgent' }, { rationale: '' }, { status: 'approved' }, { approvedBy: ids.supervisor },
    source({ page: 28 }), source({ file: 'other.pdf' }), source({ quote: 'Run the pump without a guard' }),
  ]) {
    await create(change).expect(400);
  }
  const { path } = await draft();
  await as('technician').patch(path, { version: 1 }).expect(400);
  await as('technician').patch(path, { version: 1, status: 'approved' }).expect(400);
});

test('quotes are compared as in the AI service', () => {
  expect(quoted('“Check coupling  alignment — realign', TEXT)).toBe(true);
  expect(quoted('Check coupling alignment ... Replace worn bearings', TEXT)).toBe(true);
  expect(quoted('Replace worn bearings ... Check coupling alignment', TEXT)).toBe(false);
  expect(quoted('bearings', TEXT)).toBe(false);
  expect(quoted('', TEXT)).toBe(false);
});

test('work orders and equipment need a token', async () => {
  for (const path of ['/work-orders', '/equipment']) await request(app.getHttpServer()).get(path).expect(401);
  expect((await as('technician').get('/equipment').expect(200)).body).toContainEqual({
    tag: 'P-101', type: 'Centrifugal pump', location: 'Pump house A',
  });
});

test('the agent token creates, reads and revises one draft, and nothing else', async () => {
  const agent = (name: Name, workOrder?: string) => app.get(AuthService, { strict: false }).agentToken(ids[name], workOrder);
  const creator = await agent('technician');
  const { body: made } = await call('post', '/work-orders', creator, DRAFT).expect(201);
  expect(made).toMatchObject({ status: 'draft', createdBy: 'technician@fieldops.example' });
  const path = `/work-orders/${made.id}`;
  await call('get', path, creator).expect(403); // this token is for creating only
  await call('post', '/work-orders', await agent('supervisor'), DRAFT).expect(403);

  const token = await agent('technician', made.id);
  await call('get', path, token).expect(200);
  const citations = [{ file: 'pump.pdf', page: 29, quote: 'Tighten the foundation bolts' }];
  const { body } = await call('patch', path, token, { version: 1, rationale: 'Loose bolts [1]', citations }).expect(200);
  expect(body).toMatchObject({ version: 2, rationale: 'Loose bolts [1]', citations: [{ number: 1, ...citations[0] }] });
  expect(body.history.map((h: { viaAgent: boolean }) => h.viaAgent)).toEqual([true, true]);
  await call('patch', path, token, { version: 2, citations: [{ ...citations[0], page: 28 }] }).expect(400);

  const other = await draft();
  await call('get', other.path, token).expect(403);
  await call('patch', other.path, token, { version: 1, task: 'x' }).expect(403);
  for (const route of ['/work-orders', '/equipment']) await call('get', route, token).expect(403);
  await call('post', '/work-orders', token, DRAFT).expect(403);
  await call('post', '/chat', token, { question: 'x' }).expect(403);
  await call('post', `${path}/submit`, token, { version: 2 }).expect(403);

  await as('technician').post(`${path}/submit`, { version: 2 }).expect(200);
  await call('patch', path, token, { version: 3, task: 'x' }).expect(409);
  // Not even for someone who is now a supervisor, or with a token that claims it.
  await query(url, "UPDATE users SET role = 'supervisor' WHERE id = $1", [ids.technician]);
  try {
    await call('patch', path, token, { version: 3, task: 'x' }).expect(409);
  } finally {
    await query(url, "UPDATE users SET role = 'technician' WHERE id = $1", [ids.technician]);
  }
  const forged = app.get(JwtService, { strict: false }).sign({ sub: ids.supervisor, role: 'supervisor', agent: true, workOrder: made.id });
  await call('post', `${path}/approve`, forged, { version: 3 }).expect(403);
  await call('post', `${path}/reject`, forged, { version: 3, reason: 'x' }).expect(403);
  const { body: final } = await as('technician').get(path).expect(200);
  expect(final).toMatchObject({ status: 'pending_approval', version: 3 });
  expect(final.history[2].viaAgent).toBe(false);
});

test('the database itself refuses what the API refuses', async () => {
  const { id } = await submitted();
  const approve = `UPDATE work_orders SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`;
  await expect(query(url, approve, [id, ids.technician2])).rejects.toThrow('Only a supervisor');
  await expect(query(url, approve, [id, ids.technician])).rejects.toThrow('their own work order');
  await expect(query(url, approve, [id, null])).rejects.toThrow('work_orders_approval_recorded');

  const { id: draftId } = await draft();
  await expect(query(url, approve, [draftId, ids.supervisor])).rejects.toThrow('from draft to approved');

  await query(url, approve, [id, ids.supervisor]);
  await expect(query(url, "UPDATE work_orders SET task = 'x' WHERE id = $1", [id])).rejects.toThrow('cannot be changed');
  await expect(query(url, 'DELETE FROM work_orders WHERE id = $1', [id])).rejects.toThrow('cannot be changed');
  for (const sql of [
    "UPDATE work_order_events SET reason = 'x'", 'DELETE FROM work_order_events', 'TRUNCATE work_order_events',
  ]) {
    await expect(query(url, sql)).rejects.toThrow('only be added to');
  }
});
