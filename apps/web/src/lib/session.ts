export type Session = { token: string; role: 'technician' | 'supervisor' };

const KEY = 'fieldops-token';

/** Reads the role to choose what to show. The server checks the token itself on every call. */
export function sessionFrom(token: string | null): Session | null {
  if (!token) return null;
  try {
    const { role, exp } = JSON.parse(atob(token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    return exp * 1000 > Date.now() ? { token, role } : null;
  } catch {
    return null;
  }
}

// sessionStorage: the sign-in survives a refresh and ends when the tab is closed.
export const loadSession = () => sessionFrom(sessionStorage.getItem(KEY));
export const saveSession = (session: Session) => sessionStorage.setItem(KEY, session.token);
export const clearSession = () => sessionStorage.removeItem(KEY);
