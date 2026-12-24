import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEvents } from './events.ts';

const text =
  'event: delta\ndata: {"text": "below 32°F – stop"}\n\n' +
  'event: reset\ndata: {}\n\n' +
  'event: result\ndata: {"answer": "A\\n\\nB [1].", "covered": true, "citations": []}\n\n';

async function read(content: string, size: number) {
  const bytes = new TextEncoder().encode(content);
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  });
  return Array.fromAsync(readEvents(body));
}

test('events are read whole, however they are split', async () => {
  const whole = await read(text, 10_000);
  assert.deepEqual(whole.map((e) => e.event), ['delta', 'reset', 'result']);
  assert.deepEqual(whole[0].data, { text: 'below 32°F – stop' });
  for (const size of [1, 2, 7, 50]) assert.deepEqual(await read(text, size), whole);
});

test('an unfinished event is dropped', async () => {
  assert.deepEqual(await read('event: result\ndata: {"answer": "A', 5), []);
});
