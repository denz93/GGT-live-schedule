import type { ReactNode } from 'react';
import { link, type View } from './app.tsx';
import { usePreference, type Session } from './session.ts';
import { addDays, DIVISIONS, formatDate, mediumDate, moment, pacificNow } from './time.ts';

/** The bar at the bottom of the screen: the day, and what to show of it. */
export function Controls({ view, date, children }: { view: View; date: string; children: ReactNode }) {
  return <section className="controls" aria-label="Day and filters"><DateBar view={view} date={date} />{children}</section>;
}

/** When the data on the page came from the server, and a way to ask for it again. */
export function Checked({ at, loading, error, reload }: { at: string; loading: boolean; error: string | null; reload: () => void }) {
  return (
    <p className="checked" role="status">
      {error ?? `Last checked ${moment(at)}.`} <button type="button" className="quiet" disabled={loading} aria-busy={loading} onClick={reload}>{loading ? 'Checking…' : 'Check again'}</button>
    </p>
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
        <span>{near ? mediumDate(date) : formatDate(date, { month: 'short', day: 'numeric' })}</span>
        <input type="date" value={date} aria-label="Choose a day" onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value && go(e.target.value)} />
      </label>
      <button type="button" aria-label="Day after" onClick={() => go(addDays(date, 1))}>›</button>
      <button type="button" className="quiet today" disabled={date === today} onClick={() => go(today)}>Today</button>
    </div>
  );
}

const ALL = Object.keys(DIVISIONS).map(Number);

/** The chosen divisions. None chosen means all of them. */
export const useDivisions = (session: Session) => usePreference<number[]>(session, 'divisions', []);

export function DivisionPicker({ chosen, onChange, label }: { chosen: number[]; onChange: (divisions: number[]) => void; label: string }) {
  const toggle = (d: number) => {
    const next = chosen.includes(d) ? chosen.filter((x) => x !== d) : [...chosen, d];
    onChange(next.length === ALL.length ? [] : next);
  };
  return (
    <div className="segments" role="group" aria-label={label}>
      <button type="button" aria-pressed={!chosen.length} onClick={() => onChange([])}>All</button>
      {ALL.map((d) => (
        <button key={d} type="button" aria-pressed={chosen.includes(d)} aria-label={`Division ${d}, ${DIVISIONS[d]}`} onClick={() => toggle(d)}>D{d}<span className="wide"> {DIVISIONS[d]}</span></button>
      ))}
    </div>
  );
}
