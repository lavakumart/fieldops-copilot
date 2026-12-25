import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstStep, forAttention, rejection, type WorkOrder, type WorkOrderDetails } from './work-orders.ts';

test('a work order is named after its first step', () => {
  assert.equal(firstStep('1. Lock out the power.\n2. Check the bearings.'), 'Lock out the power.');
  assert.equal(firstStep('Check 2. stage'), 'Check 2. stage');
});

test('what the role must act on comes first, otherwise the order is kept', () => {
  const orders = (['approved', 'draft', 'pending_approval', 'rejected', 'pending_approval'] as const).map(
    (status, i) => ({ id: String(i), status }) as WorkOrder,
  );
  assert.equal(forAttention(orders, 'supervisor').map((o) => o.id).join(''), '24013');
  assert.equal(forAttention(orders, 'technician').map((o) => o.id).join(''), '13024');
});

test('the latest rejection is shown only while the order is rejected', () => {
  const history = [{ action: 'rejected', reason: 'first' }, { action: 'submitted' }, { action: 'rejected', reason: 'second' }];
  assert.equal(rejection({ status: 'rejected', history } as WorkOrderDetails)?.reason, 'second');
  assert.equal(rejection({ status: 'pending_approval', history } as WorkOrderDetails), undefined);
});
