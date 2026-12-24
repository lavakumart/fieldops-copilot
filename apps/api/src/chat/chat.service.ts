import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';
import { aiServiceUrl } from '../config.js';

const TIME_LIMIT = 120_000; // for one whole answer, in milliseconds

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  /** Copies the AI service's event stream to the caller, and stops it if the caller leaves. */
  async relay(question: string, response: Response): Promise<void> {
    const left = new AbortController();
    response.on('close', () => left.abort());
    const signal = AbortSignal.any([left.signal, AbortSignal.timeout(TIME_LIMIT)]);

    let upstream: globalThis.Response;
    try {
      upstream = await fetch(`${aiServiceUrl()}/api/ask/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
        signal,
      });
      if (!upstream.ok || !upstream.body) throw new Error(`status ${upstream.status}`);
    } catch (error) {
      if (left.signal.aborted) return;
      this.logger.error(`AI service unavailable: ${error}`);
      throw new ServiceUnavailableException('The answer service is not available. Try again in a minute.');
    }

    response.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      // no-transform: a proxy that compresses the stream would hold it back until the end.
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no', // stops a proxy such as nginx from holding the text back
    });
    response.flushHeaders();
    try {
      await pipeline(Readable.fromWeb(upstream.body as ReadableStream), response, { signal, end: false });
      response.end();
    } catch (error) {
      if (left.signal.aborted) return;
      // The 200 status is already sent, so report the failure as an event.
      this.logger.error(`Answer stream broke: ${error}`);
      const data = JSON.stringify({ message: 'The answer was interrupted. Try again.' });
      response.end(`\n\nevent: error\ndata: ${data}\n\n`);
    }
  }
}
