import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service.js';
import { aiServiceUrl } from '../config.js';

const TIME_LIMIT = 110_000; // milliseconds; a slow model is followed by up to two others
const UNAVAILABLE = 'The copilot is not available. Try again in a minute.';

export type Equipment = { tag: string; type: string };

/** Starts and continues the drafting agent in the AI service. Each call gets a fresh, limited token. */
@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(private readonly auth: AuthService) {}

  /** Returns why there is no draft, or null if one was saved. */
  async start(run: string, technicianId: string, equipment: Equipment, problem: string) {
    const token = await this.auth.agentToken(technicianId, { run });
    return this.call('/api/drafts', token, { run, equipment, problem });
  }

  /** Lets a paused run look at its work order again: it revises a rejected one and ends after an approval. */
  async resume(run: string, technicianId: string, equipment: Equipment, workOrderId: string) {
    const token = await this.auth.agentToken(technicianId, { workOrder: workOrderId });
    return this.call(`/api/drafts/${run}/resume`, token, { work_order_id: workOrderId, equipment });
  }

  private async call(path: string, token: string, body: object): Promise<string | null> {
    let response: Response;
    let data: { message?: string | null; detail?: unknown };
    try {
      response = await fetch(aiServiceUrl() + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIME_LIMIT),
      });
      data = await response.json();
    } catch (error) {
      this.logger.error(`Agent unavailable: ${error}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    if (response.ok) return data.message ?? null;
    this.logger.error(`Agent failed with status ${response.status}: ${JSON.stringify(data.detail)}`);
    // The AI service words its 503 messages for the user.
    const known = response.status === 503 && typeof data.detail === 'string';
    throw new ServiceUnavailableException(known ? data.detail : UNAVAILABLE);
  }
}
