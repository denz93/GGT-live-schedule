import { useEffect, useState } from 'react';
import { Login } from './login.tsx';
import { MyCalendar } from './my-calendar.tsx';
import { Runs } from './runs.tsx';
import { loadSession, onExpired, saveSession, type Session } from './session.ts';
import { ShowUps } from './show-ups.tsx';
import { addDays, formatDate, mediumDate, pacificNow } from './time.ts';
import { Upload } from './upload.tsx';

type View = 'runs' | 'show-ups' | 'mine' | 'upload';
export interface Route { view: View; date: string; run: number | null }

/** The page is in the address after `#`: `#/runs/2027-01-10/36`. GitHub Pages only ever sees the part before it. */
function readRoute(): Route {
  const [view, date, run] = location.hash.replace(/^#\/?/, '').split('/');
  return {
    view: (['runs', 'show-ups', 'mine', 'upload'] as const).find((v) => v === view) ?? 'runs',
    date: /^20\d\d-\d\d-\d\d$/.test(date ?? '') && !Number.isNaN(Date.parse(date!)) ? date! : pacificNow().date,
    run: /^\d{1,5}$/.test(run ?? '') ? Number(run) : null,
  };
}
export const link = (view: View, date: string, run?: number) => `#/${view}/${date}${run ? `/${run}` : ''}`;

export function App() {
  const [session, setSession] = useState(loadSession);
  const [route, setRoute] = useState(readRoute);
  const change = (next: Session | null) => { saveSession(next); setSession(next); };

  useEffect(() => {
    const update = () => setRoute(readRoute());
    addEventListener('hashchange', update);
    onExpired.run = () => change(null);
    return () => removeEventListener('hashchange', update);
  }, []);

  if (!session) return <Login onLogin={change} />;

  const tabs: [View, string][] = [['runs', 'Runs'], ['show-ups', 'Show-ups'], session.role === 'driver' ? ['mine', 'My calendar'] : ['upload', 'Upload']];
  const view = tabs.some(([v]) => v === route.view) ? route.view : 'runs';
  const daily = view === 'runs' || view === 'show-ups';

  return (
    <div className="app">
      <header className="top">
        <a className="brand" href={link('runs', pacificNow().date)}>XB Run Board</a>
        <nav className="tabs" aria-label="Pages">
          {tabs.map(([v, label]) => <a key={v} href={link(v, route.date)} aria-current={v === view ? 'page' : undefined}>{label}</a>)}
        </nav>
        <div className="who">
          <span>{session.role === 'driver' ? session.driver.name : 'Coordinator'}</span>
          <button type="button" className="quiet" onClick={() => change(null)}>Log out</button>
        </div>
      </header>
      {daily && <DateBar view={view} date={route.date} />}
      <main>
        {view === 'runs' && <Runs key={route.date} session={session} date={route.date} selected={route.run} />}
        {view === 'show-ups' && <ShowUps session={session} date={route.date} />}
        {view === 'mine' && session.role === 'driver' && <MyCalendar session={session} date={route.date} />}
        {view === 'upload' && <Upload session={session} />}
      </main>
    </div>
  );
}

function DateBar({ view, date }: { view: View; date: string }) {
  const today = pacificNow().date;
  const go = (to: string) => { location.hash = link(view, to); };
  const near = date === today ? 'Today' : date === addDays(today, 1) ? 'Tomorrow' : date === addDays(today, -1) ? 'Yesterday' : null;
  return (
    <div className="datebar">
      <button type="button" aria-label="Day before" onClick={() => go(addDays(date, -1))}>‹</button>
      <label className="date">
        <strong>{near ?? formatDate(date, { weekday: 'long' })}</strong>
        <span>{near ? mediumDate(date) : formatDate(date, { month: 'long', day: 'numeric', year: 'numeric' })}</span>
        <input type="date" value={date} aria-label="Choose a day" onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value && go(e.target.value)} />
      </label>
      <button type="button" aria-label="Day after" onClick={() => go(addDays(date, 1))}>›</button>
      {date !== today && <button type="button" className="quiet" onClick={() => go(today)}>Today</button>}
    </div>
  );
}
