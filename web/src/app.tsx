import { useEffect, useState } from 'react';
import { Agreement } from './agreement.tsx';
import { Analysis } from './analysis.tsx';
import { Login } from './login.tsx';
import { MyCalendar } from './my-calendar.tsx';
import { clearSaved, keepSaved } from './offline.ts';
import { Runs } from './runs.tsx';
import { loadSession, onExpired, saveSession, type Session } from './session.ts';
import { ShowUps } from './show-ups.tsx';
import { pacificNow } from './time.ts';
import { Upload } from './upload.tsx';

export type View = 'runs' | 'show-ups' | 'analysis' | 'mine' | 'upload';
export interface Route { view: View; date: string; run: number | null }

/** My calendar is switched off until the owner decides what to do with it. The page itself is still there. */
const MY_CALENDAR: boolean = false;

/** The page is in the address after `#`: `#/runs/2027-01-10/36`. A run opens over the page it was chosen on. GitHub Pages only ever sees the part before it. */
function readRoute(): Route {
  const [view, date, run] = location.hash.replace(/^#\/?/, '').split('/');
  return {
    view: (['runs', 'show-ups', 'analysis', 'mine', 'upload'] as const).find((v) => v === view) ?? 'runs',
    date: /^20\d\d-\d\d-\d\d$/.test(date ?? '') && !Number.isNaN(Date.parse(date!)) ? date! : pacificNow().date,
    run: /^\d{1,5}$/.test(run ?? '') ? Number(run) : null,
  };
}
export const link = (view: View, date: string, run?: number) => `#/${view}/${date}${run ? `/${run}` : ''}`;

export function App() {
  const [session, setSession] = useState(loadSession);
  const change = (next: Session | null) => { saveSession(next); setSession(next); };
  const logOut = () => change(null);

  useEffect(() => { onExpired.run = logOut; }, []);
  useEffect(() => { if (!session) void clearSaved(); }, [session]);

  if (!session) return <Login onLogin={change} />;
  return <Agreement session={session} onLogout={logOut}><Site session={session} onLogout={logOut} /></Agreement>;
}

function Site({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const { token } = session;
  const [route, setRoute] = useState(readRoute);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const keep = () => document.visibilityState === 'visible' && void keepSaved(token);
    keep();
    document.addEventListener('visibilitychange', keep);
    addEventListener('online', keep);
    return () => {
      document.removeEventListener('visibilitychange', keep);
      removeEventListener('online', keep);
    };
  }, [token]);

  useEffect(() => {
    const update = () => setRoute(readRoute());
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);

  const tabs: [View, string][] = [['runs', 'Runs'], ['show-ups', 'Show-ups'], ['analysis', 'Analysis'], ['upload', 'Upload']];
  if (session.role === 'driver' && MY_CALENDAR) tabs.push(['mine', 'My calendar']);
  const view = tabs.some(([v]) => v === route.view) ? route.view : 'runs';

  return (
    <div className="app">
      <header className="top">
        <a className="brand" href={link('runs', pacificNow().date)}>XB Run Board</a>
        <nav className="tabs" aria-label="Pages">
          {tabs.map(([v, label]) => <a key={v} href={link(v, route.date)} aria-current={v === view ? 'page' : undefined}>{label}</a>)}
        </nav>
        <div className="who">
          <span>{session.role === 'driver' ? session.driver.name : 'Coordinator'}</span>
          <button type="button" className="quiet" onClick={onLogout}>Log out</button>
        </div>
      </header>
      <main>
        {view === 'runs' && <Runs session={session} date={route.date} selected={route.run} />}
        {view === 'show-ups' && <ShowUps session={session} date={route.date} selected={route.run} />}
        {view === 'analysis' && <Analysis session={session} />}
        {view === 'mine' && session.role === 'driver' && <MyCalendar session={session} date={route.date} />}
        {/* An upload goes on, and corrections stay, while the person looks at another page. */}
        {(view === 'upload' || uploading) && <div hidden={view !== 'upload'}><Upload session={session} onActive={setUploading} /></div>}
      </main>
    </div>
  );
}
