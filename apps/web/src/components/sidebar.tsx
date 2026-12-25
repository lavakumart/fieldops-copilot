import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Session } from '@/lib/session';

export function Sidebar({ role, onSignOut }: { role: Session['role']; onSignOut: () => void }) {
  const path = usePathname();
  return (
    <aside className="sidebar">
      <p className="brand">FieldOps Copilot</p>
      <nav>
        <Link href="/" aria-current={path === '/' ? 'page' : undefined}>Copilot chat</Link>
        <Link href="/work-orders" aria-current={path.startsWith('/work-orders') ? 'page' : undefined}>Work orders</Link>
        <span aria-disabled="true" title="Not available yet">Documents</span>
      </nav>
      <div className="account">
        <span>Signed in as {role}</span>
        <button onClick={onSignOut}>Sign out</button>
      </div>
    </aside>
  );
}
