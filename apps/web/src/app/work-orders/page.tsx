'use client';

import { SignedIn } from '@/components/signed-in';
import { WorkOrderList } from '@/components/work-order-list';

export default function WorkOrdersPage() {
  return <SignedIn>{(props) => <WorkOrderList {...props} />}</SignedIn>;
}
