import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import pg from 'pg';
import type { Role, TokenPayload } from '../auth/auth.guard.js';
import { AgentService, type Equipment } from './agent.service.js';
import { quoted } from './citations.js';
import type { CitationDto, CreateWorkOrderDto, EditWorkOrderDto } from './work-orders.controller.js';

type Status = 'draft' | 'pending_approval' | 'approved' | 'rejected';
type Action = 'created' | 'edited' | 'submitted' | 'approved' | 'rejected';
type User = { id: string; role: Role };
type Locked = { id: string; created_by: string; status: Status; version: number; agent_run: string | null };

const COLUMNS = `
  w.id, w.version, w.status, w.task, w.priority, w.rationale, w.citations,
  json_build_object('tag', e.tag, 'type', e.type, 'location', e.location) AS equipment,
  creator.email AS "createdBy", w.created_at AS "createdAt", w.updated_at AS "updatedAt",
  approver.email AS "approvedBy", w.approved_at AS "approvedAt", w.agent_run IS NOT NULL AS "byAgent"`;
const TABLES = `
  work_orders w
  JOIN equipment e ON e.id = w.equipment_id
  JOIN users creator ON creator.id = w.created_by
  LEFT JOIN users approver ON approver.id = w.approved_by`;
/** Your own work orders. A supervisor also sees everything that was ever submitted. $1 id, $2 role. */
const VISIBLE = `(w.created_by = $1 OR ($2 = 'supervisor' AND w.status <> 'draft'))`;

/**
 * Work orders and their approval. Roles come from the users table and not from the token,
 * because a token keeps its role for up to an hour. Migration 007 repeats the approval rules in the database.
 */
@Injectable()
export class WorkOrdersService {
  private readonly logger = new Logger(WorkOrdersService.name);

  constructor(
    @Inject(pg.Pool) private readonly pool: pg.Pool,
    private readonly agent: AgentService,
  ) {}

  async equipment() {
    return (await this.pool.query('SELECT tag, type, location FROM equipment ORDER BY tag')).rows;
  }

  list(userId: string) {
    return this.transaction(userId, async (db, user) => {
      const { rows } = await db.query(
        `SELECT ${COLUMNS} FROM ${TABLES} WHERE ${VISIBLE} ORDER BY w.updated_at DESC, w.id DESC LIMIT 200`,
        [user.id, user.role],
      );
      return rows;
    });
  }

  get(userId: string, id: string) {
    return this.transaction(userId, (db, user) => this.read(db, user, id));
  }

  /** For an agent token, a repeated call returns the draft that its run already made. */
  create({ sub, agent, run }: TokenPayload, body: CreateWorkOrderDto) {
    return this.transaction(sub, async (db, user) => {
      if (user.role !== 'technician' || (agent && !run)) throw new ForbiddenException();
      const { id: equipmentId } = await this.equipmentByTag(db, body.equipment);
      const citations = await this.checkCitations(db, body.citations);
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO work_orders (equipment_id, task, priority, rationale, citations, created_by, agent_run)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (agent_run) DO NOTHING RETURNING id`,
        [equipmentId, body.task.trim(), body.priority, body.rationale.trim(), JSON.stringify(citations), user.id,
          run ?? null],
      );
      if (!rows.length) return this.readRun(db, user, run!);
      await this.record(db, user, rows[0].id, 'created', { agent });
      return this.read(db, user, rows[0].id);
    });
  }

  async draft(userId: string, tag: string, problem: string) {
    const equipment = await this.transaction(userId, async (db, user) => {
      if (user.role !== 'technician') throw new ForbiddenException();
      return this.equipmentByTag(db, tag);
    });
    const run = randomUUID();
    let message: string | null = null;
    let failure: unknown;
    try {
      message = await this.agent.start(run, userId, equipment, problem);
    } catch (error) {
      failure = error;
    }
    // Look for the draft here instead of trusting the reply: it may be saved although the reply was lost.
    const workOrder = await this.transaction(userId, (db, user) => this.readRun(db, user, run));
    if (!workOrder && failure) throw failure;
    return { workOrder, message: workOrder ? null : (message ?? 'The copilot made no draft. Try again.') };
  }

  async revise(userId: string, id: string, version: number) {
    const { order, equipment } = await this.transaction(userId, async (db, user) => {
      const order = await this.lock(db, user, id);
      if (order.created_by !== user.id) {
        throw new ForbiddenException('Only the technician who created this work order can revise it.');
      }
      if (order.status !== 'rejected') throw new ConflictException('Only a rejected work order can be revised.');
      if (!order.agent_run) throw new ConflictException('The copilot did not draft this work order. Edit it yourself.');
      this.checkVersion(order, version);
      return { order, equipment: await this.equipmentOf(db, order.id) };
    });
    const message = await this.agent.resume(order.agent_run!, userId, equipment, order.id);
    return { workOrder: await this.get(userId, order.id), message };
  }

  /**
   * The creator, or the agent for them, edits a draft or rejected order.
   * A supervisor edits one that waits for approval.
   */
  edit({ sub, agent }: TokenPayload, id: string, body: EditWorkOrderDto) {
    const { version, equipment, task, priority, rationale, citations } = body;
    if (!equipment && !task && !priority && !rationale && !citations) throw new BadRequestException('There is nothing to change.');
    return this.transaction(sub, async (db, user) => {
      const order = await this.lock(db, user, id);
      if (order.status === 'approved') throw new ConflictException('An approved work order cannot be changed.');
      if (order.status === 'pending_approval') {
        if (user.role !== 'supervisor' || agent) {
          throw new ConflictException('This work order is waiting for approval, so only a supervisor can change it.');
        }
      } else if (order.created_by !== user.id) {
        throw new ForbiddenException('Only the technician who created this work order can change it now.');
      }
      this.checkVersion(order, version);
      const equipmentId = equipment ? (await this.equipmentByTag(db, equipment)).id : null;
      const checked = citations ? JSON.stringify(await this.checkCitations(db, citations)) : null;
      await db.query(
        `UPDATE work_orders SET equipment_id = coalesce($2, equipment_id), task = coalesce($3, task),
           priority = coalesce($4, priority), rationale = coalesce($5, rationale),
           citations = coalesce($6, citations) WHERE id = $1`,
        [order.id, equipmentId, task?.trim() ?? null, priority ?? null, rationale?.trim() ?? null, checked],
      );
      await this.record(db, user, order.id, 'edited', { agent });
      return this.read(db, user, order.id);
    });
  }

  submit(userId: string, id: string, version: number) {
    return this.transaction(userId, async (db, user) => {
      const order = await this.lock(db, user, id);
      if (order.created_by !== user.id) {
        throw new ForbiddenException('Only the technician who created this work order can submit it.');
      }
      if (order.status !== 'draft' && order.status !== 'rejected') {
        throw new ConflictException('This work order was already submitted.');
      }
      this.checkVersion(order, version);
      await db.query("UPDATE work_orders SET status = 'pending_approval' WHERE id = $1", [order.id]);
      await this.record(db, user, order.id, 'submitted');
      return this.read(db, user, order.id);
    });
  }

  async decide(userId: string, id: string, version: number, decision: 'approved' | 'rejected', reason?: string) {
    const { order, equipment, result } = await this.transaction(userId, async (db, user) => {
      if (user.role !== 'supervisor') throw new ForbiddenException();
      const order = await this.lock(db, user, id);
      if (order.created_by === user.id) {
        throw new ForbiddenException('Another supervisor must decide on your own work order.');
      }
      if (order.status !== 'pending_approval') {
        throw new ConflictException('This work order is not waiting for approval.');
      }
      this.checkVersion(order, version);
      if (decision === 'approved') {
        await db.query(
          "UPDATE work_orders SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1",
          [order.id, user.id],
        );
      } else {
        await db.query("UPDATE work_orders SET status = 'rejected' WHERE id = $1", [order.id]);
      }
      await this.record(db, user, order.id, decision, { reason });
      return { order, equipment: await this.equipmentOf(db, order.id), result: await this.read(db, user, order.id) };
    });
    // The decision is saved and stands. After an approval the paused agent run may end; if it cannot
    // be reached, nothing is lost. After a rejection it stays paused until the technician asks for a revision.
    if (decision === 'approved' && order.agent_run) {
      this.agent
        .resume(order.agent_run, order.created_by, equipment, order.id)
        .catch(() => this.logger.warn(`The agent run of work order ${order.id} is still open.`));
    }
    return result;
  }

  /** Runs the work in one transaction, with the user's current role held until it ends. */
  private async transaction<T>(userId: string, work: (db: pg.PoolClient, user: User) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await db.query('BEGIN');
      const { rows } = await db.query<User>('SELECT id, role FROM users WHERE id = $1 FOR SHARE', [userId]);
      const user = rows.at(0);
      if (!user) throw new UnauthorizedException();
      const result = await work(db, user);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK').catch((e: Error) => (broken = e));
      throw error;
    } finally {
      db.release(broken); // a broken connection is closed instead of reused
    }
  }

  /** Locks the order until the transaction ends, so two decisions cannot both succeed. */
  private async lock(db: pg.PoolClient, user: User, id: string): Promise<Locked> {
    const { rows } = await db.query<Locked>(
      `SELECT w.id, w.created_by, w.status, w.version, w.agent_run FROM work_orders w
       WHERE ${VISIBLE} AND w.id = $3 FOR UPDATE`,
      [user.id, user.role, validId(id)],
    );
    const order = rows.at(0);
    if (!order) throw notFound();
    return order;
  }

  private checkVersion(order: Locked, version: number) {
    if (order.version !== version) {
      throw new ConflictException('This work order changed after you opened it. Reload it and check again.');
    }
  }

  private async read(db: pg.PoolClient, user: User, id: string) {
    const { rows } = await db.query(
      `SELECT ${COLUMNS}, (
         SELECT json_agg(json_build_object(
           'version', h.version, 'action', h.action, 'by', u.email, 'role', h.actor_role, 'viaAgent', h.via_agent, 'at', h.created_at,
           'reason', h.reason, 'equipment', h.equipment_tag, 'task', h.task, 'priority', h.priority
         ) ORDER BY h.version)
         FROM work_order_events h JOIN users u ON u.id = h.actor_id WHERE h.work_order_id = w.id
       ) AS history
       FROM ${TABLES} WHERE ${VISIBLE} AND w.id = $3`,
      [user.id, user.role, validId(id)],
    );
    if (!rows.length) throw notFound();
    return rows[0];
  }

  /** The draft of an agent run, or null. */
  private async readRun(db: pg.PoolClient, user: User, run: string) {
    const { rows } = await db.query<{ id: string }>(
      'SELECT id FROM work_orders WHERE agent_run = $1 AND created_by = $2',
      [run, user.id],
    );
    return rows.length ? this.read(db, user, rows[0].id) : null;
  }

  private async record(
    db: pg.PoolClient,
    user: User,
    id: string,
    action: Action,
    { reason, agent }: { reason?: string; agent?: boolean } = {},
  ) {
    await db.query(
      `INSERT INTO work_order_events
         (work_order_id, version, action, actor_id, actor_role, via_agent, reason,
          equipment_tag, task, priority, rationale, citations)
       SELECT w.id, w.version, $2, $3, $4, $5, $6, e.tag, w.task, w.priority, w.rationale, w.citations
       FROM work_orders w JOIN equipment e ON e.id = w.equipment_id WHERE w.id = $1`,
      [id, action, user.id, user.role, agent ?? false, reason ?? null],
    );
  }

  private async equipmentByTag(db: pg.PoolClient, tag: string): Promise<Equipment & { id: string }> {
    const { rows } = await db.query('SELECT id, tag, type FROM equipment WHERE tag = $1', [tag]);
    if (!rows.length) throw new BadRequestException('Unknown equipment.');
    return rows[0];
  }

  private async equipmentOf(db: pg.PoolClient, workOrderId: string): Promise<Equipment> {
    const { rows } = await db.query(
      'SELECT e.tag, e.type FROM equipment e JOIN work_orders w ON w.equipment_id = e.id WHERE w.id = $1',
      [workOrderId],
    );
    return rows[0];
  }

  /** Numbers the citations, and refuses any whose quote is not on that page of the manual. */
  private async checkCitations(db: pg.PoolClient, citations: CitationDto[]) {
    const checked = [];
    for (const [i, { file, page, quote }] of citations.entries()) {
      const { rows } = await db.query<{ content: string }>(
        `SELECT content FROM chunks WHERE file_name = $1 AND page = $2
         UNION ALL
         SELECT x.content FROM manual_extracts x JOIN documents d ON d.id = x.document_id
         WHERE d.file_name = $1 AND x.page = $2`,
        [file, page],
      );
      if (!rows.some((row) => quoted(quote, row.content))) {
        throw new BadRequestException(`Source ${i + 1} was not found in the manual.`);
      }
      checked.push({ number: i + 1, file, page, quote });
    }
    return checked;
  }
}

const notFound = () => new NotFoundException('Work order not found.');

function validId(id: string): string {
  if (!/^\d{1,18}$/.test(id)) throw notFound();
  return id;
}
