import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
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
let ai: Server; // stands in for the Python service
type Call = { path: string; token: string; body: any };
let agentDoes: (call: Call) => Promise<{ status?: number; message?: string | null; detail?: unknown }>;
const agentCalls: Call[] = [];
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
  ai = createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    const seen = { path: req.url!, token: req.headers.authorization!.slice(7), body: JSON.parse(text) };
    agentCalls.push(seen);
    const { status = 200, ...reply } = await agentDoes(seen);
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply));
  });
  await once(ai.listen(0, '127.0.0.1'), 'listening');
  process.env.AI_SERVICE_URL = `http://127.0.0.1:${(ai.address() as AddressInfo).port}`;
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = module.createNestApplication({ logger: false });
  await app.init();
}, 30_000);

afterAll(async () => {
  await app?.close();
  ai?.closeAllConnections();
  ai?.close();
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
  const agent = (name: Name, workOrder?: string) => app.get(AuthService, { strict: false }).agentToken(ids[name], workOrder ? { workOrder } : { run: randomUUID() });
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

test('the agent drafts, a repeated save makes no second draft, and the run ends after approval', async () => {
  agentCalls.length = 0;
  agentDoes = async ({ token }) => {
    const first = await call('post', '/work-orders', token, DRAFT).expect(201);
    const second = await call('post', '/work-orders', token, DRAFT).expect(201);
    expect(second.body).toEqual(first.body);
    return { message: null };
  };
  const { body } = await as('technician').post('/work-orders/draft', { equipment: 'P-101', problem: ' It vibrates ' }).expect(201);
  expect(body).toMatchObject({ message: null, workOrder: { status: 'draft', version: 1, byAgent: true } });
  expect(agentCalls).toHaveLength(1);
  expect(agentCalls[0]).toMatchObject({
    path: '/api/drafts', body: { equipment: { tag: 'P-101', type: 'Centrifugal pump' }, problem: 'It vibrates' },
  });

  const { id } = body.workOrder;
  const path = `/work-orders/${id}`;
  const { run } = agentCalls[0].body;
  await as('technician').post(`${path}/revise`, { version: 1 }).expect(409); // not rejected
  await as('technician').post(`${path}/submit`, { version: 1 }).expect(200);
  await as('supervisor').post(`${path}/reject`, { version: 2, reason: 'Add the bolts' }).expect(200);
  expect(agentCalls).toHaveLength(1); // a rejection alone does not wake the agent

  agentDoes = async ({ token }) => {
    await call('patch', path, token, { version: 3, task: 'Check the bolts' }).expect(200);
    return { message: null };
  };
  await as('supervisor').post(`${path}/revise`, { version: 3 }).expect(403);
  await as('technician2').post(`${path}/revise`, { version: 3 }).expect(404);
  await as('technician').post(`${path}/revise`, { version: 2 }).expect(409);
  const revised = await as('technician').post(`${path}/revise`, { version: 3 }).expect(200);
  expect(revised.body).toMatchObject({ message: null, workOrder: { status: 'rejected', version: 4, task: 'Check the bolts' } });
  expect(agentCalls.at(-1)).toMatchObject({ path: `/api/drafts/${run}/resume`, body: { work_order_id: id } });

  await as('technician').post(`${path}/submit`, { version: 4 }).expect(200);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  agentDoes = async () => {
    await held;
    return { status: 500 };
  };
  // The supervisor does not wait for the agent, and its failure changes nothing.
  await as('supervisor').post(`${path}/approve`, { version: 5 }).expect(200);
  await vi.waitFor(() => expect(agentCalls).toHaveLength(3));
  release();
  expect((await statusOf(id)).status).toBe('approved');
});

test('no draft: the reason or the failure is passed on', async () => {
  const ask = (name: Name = 'technician', body: object = { equipment: 'P-101', problem: 'x' }) =>
    as(name).post('/work-orders/draft', body);
  agentDoes = async () => ({ message: 'The manual does not cover this.' });
  expect((await ask().expect(201)).body).toEqual({ workOrder: null, message: 'The manual does not cover this.' });
  agentDoes = async () => ({ status: 503, detail: 'No Gemini model is available right now.' });
  expect((await ask().expect(503)).body.message).toContain('No Gemini model');
  agentDoes = async () => ({ status: 500, detail: 'secret detail' });
  expect((await ask().expect(503)).body.message).not.toContain('secret');
  // Saved, although the agent failed afterwards.
  agentDoes = async ({ token }) => {
    await call('post', '/work-orders', token, DRAFT).expect(201);
    return { status: 500 };
  };
  expect((await ask().expect(201)).body.workOrder.status).toBe('draft');

  agentCalls.length = 0;
  await ask('supervisor').expect(403);
  await ask('technician', { equipment: 'X-1', problem: 'x' }).expect(400);
  await ask('technician', { equipment: 'P-101', problem: ' ' }).expect(400);
  const { path } = await draft();
  await as('technician').post(`${path}/submit`, { version: 1 }).expect(200);
  await as('supervisor').post(`${path}/reject`, { version: 2, reason: 'x' }).expect(200);
  await as('technician').post(`${path}/revise`, { version: 3 }).expect(409); // not drafted by the agent
  expect(agentCalls).toEqual([]);
});

test("the AI service's database role reaches the manuals but not users or work orders", async () => {
  const asAi = (sql: string) => query(url, `SET ROLE fieldops_ai; ${sql}`);
  await asAi(`WITH d AS (INSERT INTO documents (file_name) VALUES ('ai.pdf') RETURNING id, file_name)
    INSERT INTO chunks (document_id, file_name, page, content) SELECT id, file_name, 1, 'x' FROM d;
    INSERT INTO manual_extracts (document_id, kind, page, content)
      SELECT id, 'table', 1, 'x' FROM documents WHERE file_name = 'ai.pdf';
    DELETE FROM documents WHERE file_name = 'ai.pdf' AND false;
    CREATE TABLE agent.probe (id int); DROP TABLE agent.probe`);
  for (const sql of [
    'SELECT 1 FROM users', 'SELECT 1 FROM work_orders', 'SELECT 1 FROM work_order_events',
    "UPDATE work_orders SET status = 'approved'", 'ALTER TABLE work_orders DISABLE TRIGGER ALL',
    'CREATE TABLE public.probe (id int)', 'DROP TRIGGER work_orders_check_change ON work_orders',
  ]) {
    await expect(asAi(sql), sql).rejects.toThrow(/permission denied|must be owner/);
  }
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
