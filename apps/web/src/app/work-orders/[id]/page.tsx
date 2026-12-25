'use client';

import { useParams } from 'next/navigation';
import { SignedIn } from '@/components/signed-in';
import { WorkOrderReview } from '@/components/work-order-review';

export default function WorkOrderPage() {
  const { id } = useParams<{ id: string }>();
  return <SignedIn>{(props) => <WorkOrderReview key={id} id={id} {...props} />}</SignedIn>;
}
