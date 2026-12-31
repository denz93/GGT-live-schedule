import { useState, type FormEvent } from 'react';
import { request, type Session } from './session.ts';

export function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [coordinator, setCoordinator] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      onLogin(coordinator
        ? await request<Session>('coordinator/login', undefined, { password: form.get('password') })
        : await request<Session>('login', undefined, { name: form.get('name'), seniority: Number(form.get('seniority')) }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form onSubmit={submit} key={String(coordinator)}>
        <h1>XB Run Board</h1>
        <p>{coordinator ? 'For the person who checks and corrects the uploaded files.' : 'For Golden Gate Transit drivers. Log in with your name and number as they are on the seniority list.'}</p>
        {coordinator ? (
          <label>Coordinator password<input name="password" type="password" autoComplete="current-password" required /></label>
        ) : (
          <>
            <label>First and last name<input name="name" autoComplete="name" autoCapitalize="words" spellCheck={false} required maxLength={100} /></label>
            <label>Seniority number<input name="seniority" inputMode="numeric" pattern="[0-9]{1,4}" title="Digits only" autoComplete="off" required /></label>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="main" disabled={busy} aria-busy={busy}>{busy ? 'Checking…' : 'Log in'}</button>
        <button type="button" className="quiet" onClick={() => { setCoordinator(!coordinator); setError(null); }}>{coordinator ? 'I am a driver' : 'Coordinator login'}</button>
        <small>Not an official Golden Gate Transit site.</small>
      </form>
    </main>
  );
}
