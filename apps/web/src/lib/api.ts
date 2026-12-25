import { type ChatEvent, readEvents } from './events';
import { type Session, sessionFrom } from './session';
import type { Equipment, Priority, WorkOrder, WorkOrderDetails } from './work-orders';

const UNREACHABLE = 'Cannot reach the server. Check your connection and try again.';

/** A failure with a message to show to the user. */
export class ApiError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

type Init = { method?: 'GET' | 'PATCH'; token?: string; signal?: AbortSignal };

async function send(path: string, body?: object, init: Init = {}) {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: init.method ?? 'POST',
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(init.token && { Authorization: `Bearer ${init.token}` }),
      },
      body: body && JSON.stringify(body),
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
  const { accessToken } = await (await send('/auth/login', { email, password })).json();
  const session = sessionFrom(accessToken);
  if (!session) throw new ApiError('Sign-in failed. Try again.');
  return session;
}

export async function* ask(question: string, token: string, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const response = await send('/chat', { question }, { token, signal });
  try {
    yield* readEvents(response.body!);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ApiError('The answer was interrupted. Try again.');
  }
}

const get = async (path: string, token: string) => (await send(path, undefined, { method: 'GET', token })).json();
const orderPath = (id: string) => `/work-orders/${encodeURIComponent(id)}`;

export const listEquipment = (token: string): Promise<Equipment[]> => get('/equipment', token);
export const listWorkOrders = (token: string): Promise<WorkOrder[]> => get('/work-orders', token);
export const getWorkOrder = (id: string, token: string): Promise<WorkOrderDetails> => get(orderPath(id), token);

/** Asks the agent for a draft. Without a work order, the message says why. */
export async function draftWorkOrder(
  equipment: string,
  problem: string,
  token: string,
): Promise<{ workOrder: WorkOrderDetails | null; message: string | null }> {
  return (await send('/work-orders/draft', { equipment, problem }, { token })).json();
}

/** Asks the agent to revise its rejected draft. A message says why it changed nothing. */
export async function reviseWorkOrder(
  id: string,
  version: number,
  token: string,
): Promise<{ workOrder: WorkOrderDetails; message: string | null }> {
  return (await send(`${orderPath(id)}/revise`, { version }, { token })).json();
}

export async function editWorkOrder(
  id: string,
  body: { version: number; equipment: string; priority: Priority; task: string },
  token: string,
): Promise<WorkOrderDetails> {
  return (await send(orderPath(id), body, { method: 'PATCH', token })).json();
}

export async function changeWorkOrder(
  id: string,
  action: 'submit' | 'approve' | 'reject',
  body: { version: number; reason?: string },
  token: string,
): Promise<WorkOrderDetails> {
  return (await send(`${orderPath(id)}/${action}`, body, { token })).json();
}
