import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';

const DELTA = 'event: delta\ndata: {"text": "Lock out – first"}\n\n';
const RESULT = 'event: result\ndata: {"covered": true}\n\n';
const SSE = { 'Content-Type': 'text/event-stream' };

let app: INestApplication;
let api: string;
let token: string;
let ai: Server; // stands in for the Python service
let answer: RequestListener;
let calls = 0;

const listen = async (server: Server, port = 0) => {
  await once(server.listen(port, '127.0.0.1'), 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const chat = (init: { question?: unknown; auth?: string; signal?: AbortSignal } = {}) =>
  fetch(`${api}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: init.auth ?? `Bearer ${token}` },
    body: JSON.stringify({ question: 'question' in init ? init.question : 'How do I lock out?' }),
    signal: init.signal,
  });

beforeAll(async () => {
  ai = createServer((req, res) => {
    calls++;
    answer(req, res);
  });
  process.env.AI_SERVICE_URL = await listen(ai);
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = module.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  api = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  token = app.get(JwtService, { strict: false }).sign({ sub: '1', role: 'technician' });
});

afterAll(async () => {
  await app?.close();
  ai.closeAllConnections();
  ai.close();
});

beforeEach(() => {
  calls = 0;
});

test('without a valid token the AI service is never called', async () => {
  for (const auth of ['', 'Bearer nonsense']) expect((await chat({ auth })).status).toBe(401);
  expect(calls).toBe(0);
});

test('an empty, missing or long question is rejected', async () => {
  for (const question of ['  ', undefined, 'x'.repeat(1001)]) {
    expect((await chat({ question })).status).toBe(400);
  }
  expect(calls).toBe(0);
});

test('text reaches the caller before the answer is finished', async () => {
  let finish = () => {};
  answer = (_req, res) => {
    res.writeHead(200, SSE).write(DELTA);
    finish = () => res.end(RESULT);
  };
  const response = await chat();
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  expect(response.headers.get('cache-control')).toContain('no-transform');
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader.read()).value).toBe(DELTA); // the AI service is still writing here
  finish();
  expect((await reader.read()).value).toBe(RESULT);
  expect((await reader.read()).done).toBe(true);
});

test('when the caller leaves, the AI request is stopped', async () => {
  let stopped: Promise<unknown> = Promise.reject(new Error('not called'));
  stopped.catch(() => {});
  answer = (_req, res) => {
    stopped = once(res, 'close');
    res.writeHead(200, SSE).write(DELTA);
  };
  const caller = new AbortController();
  const response = await chat({ signal: caller.signal });
  await response.body!.getReader().read();
  caller.abort();
  await Promise.race([stopped, sleep(2000).then(() => Promise.reject(new Error('still running')))]);
});

test('a stream that breaks ends with an error event', async () => {
  answer = (_req, res) => {
    res.writeHead(200, SSE).write(DELTA, () => res.destroy());
  };
  const text = await (await chat()).text();
  expect(text.startsWith(DELTA)).toBe(true);
  expect(text).toContain('event: error\ndata: {"message":"The answer was interrupted. Try again."}\n\n');
});

test('a failing or stopped AI service gives 503 without internal details', async () => {
  answer = (_req, res) => res.writeHead(500).end('secret detail');
  const failed = await chat();
  expect(failed.status).toBe(503);
  expect(await failed.text()).not.toContain('secret detail');

  const url = process.env.AI_SERVICE_URL;
  process.env.AI_SERVICE_URL = 'http://127.0.0.1:1';
  expect((await chat()).status).toBe(503);
  process.env.AI_SERVICE_URL = url;
});
