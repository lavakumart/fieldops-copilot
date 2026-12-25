'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { clearSession, loadSession, type Session } from '@/lib/session';
import { Sidebar } from './sidebar';

export type PageProps = { session: Session; onExpired: () => void };

/** The sidebar and a page for signed-in users. Everyone else goes to the login page. */
export function SignedIn({ children }: { children: (props: PageProps) => ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);

  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);
  const expire = useCallback(() => {
    clearSession();
    router.replace('/login?expired');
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
      {children({ session, onExpired: expire })}
    </div>
  );
}
