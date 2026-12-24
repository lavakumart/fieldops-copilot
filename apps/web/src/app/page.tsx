'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Chat } from '@/components/chat';
import { Sidebar } from '@/components/sidebar';
import { clearSession, loadSession, type Session } from '@/lib/session';

export default function ChatPage() {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);

  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);

  useEffect(() => {
    const saved = loadSession();
    if (saved) setSession(saved);
    else signOut();
  }, [signOut]);

  if (!session) return null;
  return (
    <div className="shell">
      <Sidebar role={session.role} onSignOut={signOut} />
      <Chat session={session} onExpired={signOut} />
    </div>
  );
}
