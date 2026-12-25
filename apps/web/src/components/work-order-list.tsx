import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, listWorkOrders } from '@/lib/api';
import { capitalize, firstStep, forAttention, STATUS, type WorkOrder } from '@/lib/work-orders';
import type { PageProps } from './signed-in';

export function WorkOrderList({ session, onExpired }: PageProps) {
  const [orders, setOrders] = useState<WorkOrder[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let left = false;
    listWorkOrders(session.token)
      .then((found) => !left && setOrders(forAttention(found, session.role)))
      .catch((e) => {
        if (left) return;
        if (e instanceof ApiError && e.status === 401) onExpired();
        else setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
      });
    return () => {
      left = true;
    };
  }, [session, onExpired]);

  return (
    <main className="main">
      <h1>Work orders</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {!orders && !error && <p role="status">Loading…</p>}
      {orders?.length === 0 && (
        <p>
          {session.role === 'technician'
            ? 'No work orders yet. Ask the copilot a question, then choose “Draft work order”.'
            : 'No work orders have been submitted yet.'}
        </p>
      )}
      {orders?.map((order) => (
        <Link key={order.id} className="card order" href={`/work-orders/${order.id}`}>
          <h2>{order.equipment.tag}: {firstStep(order.task)}</h2>
          <p>
            <span className={`state ${order.status}`}>{capitalize(STATUS[order.status])}</span>
            {' · '}{capitalize(order.priority)} priority · No. {order.id} · {new Date(order.updatedAt).toLocaleString()}
          </p>
        </Link>
      ))}
    </main>
  );
}
