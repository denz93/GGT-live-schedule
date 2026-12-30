import { useEffect, useMemo, useRef, useState } from 'react';
import type { Day, Run } from '../../src/api/types.ts';
import { link } from './app.tsx';
import { RunSheet } from './run-sheet.tsx';
import { useData, usePreference, type Session } from './session.ts';
import { clock, cost, daysBetween, DIVISIONS, duration, longDate, moment, shortClock, signupText, useNow } from './time.ts';

export function Runs({ session, date, selected }: { session: Session; date: string; selected: number | null }) {
  const { data, error, reload } = useData<Day>(`day?date=${date}`, session.token);
  const [division, setDivision] = usePreference<number | null>(session, 'division', null);
  const [only, setOnly] = usePreference<'open' | 'xb' | null>(session, 'only', null);
  const [search, setSearch] = useState('');

  const inDivision = useMemo(() => data?.runs.filter((r) => !division || r.startDivision === division) ?? [], [data, division]);
  const shown = inDivision.filter((r) => (search ? String(r.run).startsWith(search) : only === 'open' ? r.open : only === 'xb' ? r.extraBoard : true));
  const count = { open: inDivision.filter((r) => r.open).length, xb: inDivision.filter((r) => r.extraBoard).length };
  const toggle = (value: 'open' | 'xb') => setOnly(only === value ? null : value);

  return (
    <>
      <div className="filters">
        <div className="segments" role="group" aria-label="Division where the run starts">
          <button type="button" aria-pressed={!division} onClick={() => setDivision(null)}>All</button>
          {Object.entries(DIVISIONS).map(([d, name]) => (
            <button key={d} type="button" aria-pressed={division === Number(d)} aria-label={`Division ${d}, ${name}`} onClick={() => setDivision(Number(d))}>D{d}<span className="wide"> {name}</span></button>
          ))}
        </div>
        <button type="button" className="chip open" aria-pressed={only === 'open'} onClick={() => toggle('open')}>Open {data?.markupConfirmedAt ? count.open : ''}</button>
        <button type="button" className="chip xb" aria-pressed={only === 'xb'} onClick={() => toggle('xb')}><span className="wide">Extra board </span><span className="narrow">XB </span>{data ? count.xb : ''}</button>
        <input className="find" type="search" inputMode="numeric" placeholder="Run no." aria-label="Find a run by number" value={search} onChange={(e) => setSearch(e.target.value.replace(/\D/g, ''))} />
      </div>
      {data && <DayNote day={data} />}
      {error && <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p>}
      {!data && !error && <p className="notice">Loading runs…</p>}
      {data && !data.runs.length && <p className="notice">No runs for {longDate(date)}. {data.service || !data.signup ? 'No shake-up that covers this day has been loaded.' : 'The runbook of this shake-up is missing, or does not say which service runs that day.'}</p>}
      {data && data.runs.length > 0 && !shown.length && (
        <p className="notice">
          {search ? `No run starting with ${search} here on this day.` : only === 'open' && !data.markupConfirmedAt ? 'Open runs come from the mark-up, which is not in yet for this day.' : 'No runs match.'}{' '}
          <button type="button" className="quiet" onClick={() => { setSearch(''); setOnly(null); setDivision(null); }}>Show all runs</button>
        </p>
      )}
      {data && shown.length > 0 && <Timeline all={data.runs} runs={shown} date={date} />}
      {selected && <RunSheet session={session} date={date} run={selected} onClose={() => { location.hash = link('runs', date); }} />}
    </>
  );
}

const SERVICE = { weekday: 'weekday', saturday: 'Saturday', sunday: 'Sunday and holiday' };

function DayNote({ day }: { day: Day }) {
  return (
    <p className="daynote">
      {day.holiday && <strong>{day.holiday}. </strong>}
      {day.service && `${day.runs.length} runs, ${SERVICE[day.service]} service. `}
      {day.signup && `Shake-up ${signupText(day.signup)}. `}
      {day.markupConfirmedAt ? `Mark-up confirmed ${moment(day.markupConfirmedAt)}.` : <em>No mark-up for this day yet, so open runs are not shown.</em>}
    </p>
  );
}

function Timeline({ all, runs, date }: { all: Run[]; runs: Run[]; date: string }) {
  // The scale covers the whole day, so that it does not jump when the filter changes.
  const from = Math.floor(Math.min(...all.map((r) => r.start)) / 60) * 60;
  const to = Math.ceil(Math.max(...all.map((r) => r.end)) / 60) * 60;
  const left = (minute: number) => ((minute - from) / (to - from)) * 100;
  const hours = Array.from({ length: (to - from) / 60 + 1 }, (_, i) => from + i * 60);

  const now = useNow();
  // A run stays on the day it started, so just after midnight yesterday's late runs still have the line.
  const minute = daysBetween(date, now.date) * 1440 + now.seconds / 60;
  const live = minute >= from && minute <= to;

  const next = runs.findIndex((r) => r.start >= minute);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    // Once, on opening today: bring the runs that start about now into view.
    if (live && next > 3) list.current?.children[next - 3]?.scrollIntoView({ block: 'start' });
  }, []);

  return (
    <section className="timeline" aria-label={`Runs on ${longDate(date)} by start time`}>
      <div className="axis" aria-hidden="true">
        {hours.slice(0, -1).map((h) => <span key={h} className={(h / 60) % 3 ? 'minor' : ''} style={{ left: `${left(h)}%` }}>{shortClock(h).replace(':00', '')}</span>)}
        {live && <time className="flag" style={{ left: `clamp(2.9rem, ${left(minute)}%, 100% - 2.9rem)` }}>{clock(Math.floor(minute)).replace(' ', `:${String(now.seconds % 60).padStart(2, '0')} `)}</time>}
      </div>
      <div className="rows">
        {hours.slice(1, -1).map((h) => <i key={h} className={(h / 60) % 3 ? 'hour minor' : 'hour'} style={{ left: `${left(h)}%` }} />)}
        <ol ref={list}>
          {runs.map((r) => {
            const right = left(r.start) > 50;
            return (
              <li key={r.run}>
                <a
                  className={`run${r.open ? ' open' : r.extraBoard ? ' xb' : ''}${live && minute >= r.end ? ' done' : ''}${right ? ' right' : ''}`}
                  href={link('runs', date, r.run)}
                  style={right ? { right: `${100 - left(r.end)}%`, minWidth: `${left(r.end) - left(r.start)}%` } : { left: `${left(r.start)}%`, minWidth: `${left(r.end) - left(r.start)}%` }}
                >
                  <i className="bar" style={{ width: `${left(r.end) - left(r.start)}cqw` }} />
                  <span className="line"><b>{r.run}</b>{r.open && <em>Open</em>}{r.extraBoard && <em>XB</em>}<span className="cost">{cost(r.cost)}</span></span>
                  <span className="line"><span>{shortClock(r.start)}–{shortClock(r.end)}</span><span className="hours">{r.onDuty === null ? 'hours N/A' : duration(r.onDuty)}</span></span>
                </a>
              </li>
            );
          })}
        </ol>
        {live && <div className="now" style={{ left: `${left(minute)}%` }} aria-hidden="true" />}
      </div>
    </section>
  );
}
