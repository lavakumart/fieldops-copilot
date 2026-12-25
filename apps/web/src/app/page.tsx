'use client';

import { Chat } from '@/components/chat';
import { SignedIn } from '@/components/signed-in';

export default function ChatPage() {
  return <SignedIn>{(props) => <Chat {...props} />}</SignedIn>;
}
