'use client';

import { useRouter } from 'next/navigation';
import { type SubmitEvent, useEffect, useState } from 'react';
import { ApiError, login } from '@/lib/api';
import { saveSession } from '@/lib/session';

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(location.search).has('expired')) setError('Your sign-in has expired. Sign in again. Unsaved edits were not kept.');
  }, []);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      saveSession(await login(String(form.get('email')), String(form.get('password'))));
      router.replace('/');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Sign-in failed. Try again.');
      setBusy(false);
    }
  }

  return (
    <main className="login">
      {/* method="post" keeps the password out of the address bar if it is sent before the page is ready. */}
      <form className="login-card" method="post" onSubmit={submit}>
        <h1>FieldOps Copilot</h1>
        <p>Sign in as a technician or supervisor</p>
        <label className="field">
          Work email
          <input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label className="field">
          Password
          <input name="password" type="password" autoComplete="current-password" maxLength={72} required />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
