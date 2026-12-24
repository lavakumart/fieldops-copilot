import { type ChatEvent, readEvents } from './events';
import { type Session, sessionFrom } from './session';

const UNREACHABLE = 'Cannot reach the server. Check your connection and try again.';

/** A failure with a message to show to the user. */
export class ApiError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

async function post(path: string, body: object, init: { token?: string; signal?: AbortSignal } = {}) {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(init.token && { Authorization: `Bearer ${init.token}` }),
      },
      body: JSON.stringify(body),
      signal: init.signal,
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(UNREACHABLE);
  }
  if (response.ok) return response;
  // NestJS sends a string, or a list for an invalid form. The proxy sends plain text.
  const message = (await response.json().catch(() => null))?.message;
  throw new ApiError(typeof message === 'string' ? message : response.status === 400 ? 'Check what you typed and try again.' : UNREACHABLE, response.status);
}

export async function login(email: string, password: string): Promise<Session> {
  const { accessToken } = await (await post('/auth/login', { email, password })).json();
  const session = sessionFrom(accessToken);
  if (!session) throw new ApiError('Sign-in failed. Try again.');
  return session;
}

export async function* ask(question: string, token: string, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const response = await post('/chat', { question }, { token, signal });
  try {
    yield* readEvents(response.body!);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ApiError('The answer was interrupted. Try again.');
  }
}
