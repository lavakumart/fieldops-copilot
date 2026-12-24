export type Citation = { number: number; file: string; page: number; quote: string };

/** What POST /chat sends. Described in ask_stream() in services/ai-engine/ask.py. */
export type ChatEvent =
  | { event: 'delta'; data: { text: string } }
  | { event: 'reset'; data: object }
  | { event: 'result'; data: { answer: string; covered: boolean; citations: Citation[] } }
  | { event: 'error'; data: { message: string } };

/** Reads server-sent events, however the network splits them. An unfinished last event is dropped. */
export async function* readEvents(body: ReadableStream<Uint8Array<ArrayBuffer>>): AsyncGenerator<ChatEvent> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (event && data) yield { event, data: JSON.parse(data) } as ChatEvent;
      }
    }
  } finally {
    await reader.cancel().catch(() => {}); // tells the server to stop if we leave early
  }
}
