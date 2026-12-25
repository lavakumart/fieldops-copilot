import { useCallback, useEffect, useState } from 'react';
import { ApiError, changeWorkOrder, editWorkOrder, getWorkOrder, listEquipment, reviseWorkOrder } from '@/lib/api';
import {
  capitalize, type Equipment, PRIORITIES, type Priority, rejection, STATUS, type WorkOrderDetails,
} from '@/lib/work-orders';
import type { PageProps } from './signed-in';

const TITLE: Record<WorkOrderDetails['status'], string> = {
  draft: 'Draft work order',
  pending_approval: 'Review draft work order',
  approved: 'Approved work order',
  rejected: 'Rejected work order',
};

/** Shows only the actions that make sense for this role and status. The server decides what is allowed. */
export function WorkOrderReview({ id, session, onExpired }: PageProps & { id: string }) {
  const [order, setOrder] = useState<WorkOrderDetails | null>(null);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [form, setForm] = useState<{ equipment: string; priority: Priority; task: string } | null>(null);
  const [reason, setReason] = useState<string | null>(null); // null: the rejection form is closed
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<{ message: string; reload?: boolean } | null>(null);

  const show = useCallback((next: WorkOrderDetails) => {
    setOrder(next);
    setForm({ equipment: next.equipment.tag, priority: next.priority, task: next.task });
    setReason(null);
  }, []);

  /** Runs one request at a time. What the user typed stays on screen if it fails. */
  const run = useCallback(
    async (label: string, work: () => Promise<string | void>) => {
      setBusy(label);
      setError(null);
      setNote('');
      try {
        setNote((await work()) ?? '');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return onExpired();
        const message = e instanceof ApiError ? e.message : 'Something went wrong. Try again.';
        setError({ message, reload: e instanceof ApiError && e.status === 409 });
      } finally {
        setBusy('');
      }
    },
    [onExpired],
  );

  const load = useCallback(
    () =>
      run('Loading…', async () => {
        const [found, all] = await Promise.all([getWorkOrder(id, session.token), listEquipment(session.token)]);
        setEquipment(all);
        show(found);
      }),
    [id, session, run, show],
  );
  useEffect(() => void load(), [load]);

  if (!order || !form) {
    return (
      <main className="main">
        <h1>Work order</h1>
        {error ? <p className="error" role="alert">{error.message}</p> : <p role="status">Loading…</p>}
      </main>
    );
  }

  const supervisor = session.role === 'supervisor';
  const editable = supervisor ? order.status === 'pending_approval' : order.status === 'draft' || order.status === 'rejected';
  const edited = form.equipment !== order.equipment.tag || form.priority !== order.priority || form.task !== order.task;
  const rejected = rejection(order);
  const { version } = order;
  const { token } = session;

  const save = () =>
    run('Saving…', async () => {
      show(await editWorkOrder(id, { version, ...form }, token));
      return 'Your edits are saved.';
    });
  const change = (action: 'submit' | 'approve' | 'reject', done: string) =>
    run('Saving…', async () => {
      show(await changeWorkOrder(id, action, { version, ...(action === 'reject' && { reason: reason ?? '' }) }, token));
      return done;
    });
  const revise = () =>
    run('The copilot is revising the draft. This can take a minute…', async () => {
      const { workOrder, message } = await reviseWorkOrder(id, version, token);
      show(workOrder);
      return message ?? 'The copilot revised the draft. Check it, then submit it again.';
    });

  // A decision or submission covers what is saved, so unsaved edits must be saved first.
  const blocked = Boolean(busy) || edited;
  // Also while a rejection is being written, so that it cannot go out next to unsaved edits.
  const locked = !editable || Boolean(busy) || reason !== null;

  return (
    <main className="main">
      <h1>{TITLE[order.status]}</h1>
      <p className={`state ${order.status}`}>
        Status: {STATUS[order.status]}
        {order.approvedAt && ` by ${order.approvedBy}, ${new Date(order.approvedAt).toLocaleString()}`}
      </p>
      {rejected && (
        <section className="card">
          <h2>Why it was rejected</h2>
          <p className="answer">{rejected.reason}</p>
        </section>
      )}
      <label className="field">
        Equipment
        <select
          value={form.equipment}
          disabled={locked}
          onChange={(e) => setForm({ ...form, equipment: e.target.value })}
        >
          {equipment.map(({ tag, type }) => <option key={tag} value={tag}>{tag} {type.toLowerCase()}</option>)}
        </select>
      </label>
      <label className="field">
        Priority
        <select
          value={form.priority}
          disabled={locked}
          onChange={(e) => setForm({ ...form, priority: e.target.value as Priority })}
        >
          {PRIORITIES.map((p) => <option key={p} value={p}>{capitalize(p)}</option>)}
        </select>
      </label>
      <label className="field">
        Task
        <textarea
          value={form.task}
          readOnly={locked}
          maxLength={4000}
          onChange={(e) => setForm({ ...form, task: e.target.value })}
        />
      </label>
      <section className="card">
        <h2>{order.byAgent ? 'Why the copilot suggests this' : 'Why this is needed'}</h2>
        <p className="answer">{order.rationale}</p>
      </section>
      <section className="card">
        <h2>Sources from the manual</h2>
        {order.citations.map((c) => (
          <div key={c.number}>
            <p>[{c.number}] {c.file}, PDF page {c.page}</p>
            <blockquote>{c.quote}</blockquote>
          </div>
        ))}
      </section>

      {editable && reason === null && (
        <div className="actions">
          {supervisor ? (
            <button className="button" disabled={blocked} onClick={() => change('approve', 'Approved.')}>Approve</button>
          ) : (
            <button className="button" disabled={blocked} onClick={() => change('submit', 'Submitted. A supervisor will review it.')}>
              Submit for approval
            </button>
          )}
          <button className="button secondary" disabled={Boolean(busy) || !edited || !form.task.trim()} onClick={save}>Save edits</button>
          {supervisor && (
            <button className="button secondary" disabled={blocked} onClick={() => setReason('')}>Reject</button>
          )}
          {rejected && order.byAgent && (
            <button className="button secondary" disabled={blocked} onClick={revise}>Ask the copilot to revise</button>
          )}
        </div>
      )}
      {editable && edited && !busy && <p>Save your edits before you go on.</p>}
      {editable && reason !== null && (
        <form
          className="card"
          onSubmit={(event) => {
            event.preventDefault();
            void change('reject', 'Rejected. The technician can now revise it.');
          }}
        >
          <label className="field">
            Reason for the rejection
            <textarea value={reason} maxLength={2000} autoFocus onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="actions">
            <button className="button" disabled={Boolean(busy) || !reason.trim()}>Reject work order</button>
            <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => setReason(null)}>Cancel</button>
          </div>
        </form>
      )}
      <p className="status" role="status">{busy || note}</p>
      {error && (
        <div className="actions" role="alert">
          <p className="error">{error.message}</p>
          {error.reload && <button className="button secondary" onClick={load}>Reload</button>}
        </div>
      )}

      <section className="card">
        <h2>History</h2>
        <ol className="history">
          {order.history.map((entry) => (
            <li key={entry.version}>
              {capitalize(entry.action)} by {entry.viaAgent && 'the copilot for '}{entry.by}, {new Date(entry.at).toLocaleString()}
              {entry.reason && `: ${entry.reason}`}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
