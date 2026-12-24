import type { Session } from '@/lib/session';

export function Sidebar({ role, onSignOut }: { role: Session['role']; onSignOut: () => void }) {
  return (
    <aside className="sidebar">
      <p className="brand">FieldOps Copilot</p>
      <nav>
        <a href="/" aria-current="page">Copilot chat</a>
        <span aria-disabled="true" title="Not available yet">Work orders</span>
        <span aria-disabled="true" title="Not available yet">Documents</span>
      </nav>
      <div className="account">
        <span>Signed in as {role}</span>
        <button onClick={onSignOut}>Sign out</button>
      </div>
    </aside>
  );
}
