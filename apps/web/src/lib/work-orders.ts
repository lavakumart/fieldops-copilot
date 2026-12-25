import type { Citation } from './events';

export const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];
export type Equipment = { tag: string; type: string; location: string };

export type WorkOrder = {
  id: string;
  /** Sent back with every change, so the server can refuse one made on an outdated page. */
  version: number;
  status: 'draft' | 'pending_approval' | 'approved' | 'rejected';
  equipment: Equipment;
  task: string;
  priority: Priority;
  rationale: string;
  citations: Citation[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  byAgent: boolean;
};

export type HistoryEntry = {
  version: number;
  action: 'created' | 'edited' | 'submitted' | 'approved' | 'rejected';
  by: string;
  role: string;
  viaAgent: boolean;
  at: string;
  reason: string | null;
};
export type WorkOrderDetails = WorkOrder & { history: HistoryEntry[] };

export const STATUS: Record<WorkOrder['status'], string> = {
  draft: 'draft, not submitted yet',
  pending_approval: 'waiting for supervisor approval',
  approved: 'approved',
  rejected: 'rejected',
};

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The first line of the task without its number, to name the order in a list. */
export const firstStep = (task: string) => task.split('\n')[0].replace(/^\d+\.\s+/, '');

/** Why it was rejected, while it is. */
export const rejection = (order: WorkOrderDetails) =>
  order.status === 'rejected' ? order.history.findLast((entry) => entry.action === 'rejected') : undefined;

/** What this role has to act on comes first. Otherwise the order from the server stays: newest first. */
export function forAttention(orders: WorkOrder[], role: string): WorkOrder[] {
  const waits = (order: WorkOrder) =>
    role === 'supervisor' ? order.status === 'pending_approval' : ['draft', 'rejected'].includes(order.status);
  return [...orders.filter(waits), ...orders.filter((order) => !waits(order))];
}
