import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Day, Run } from '../../src/api/types.ts';
import { link } from './app.tsx';
import { Controls, DivisionPicker, useDivisions } from './controls.tsx';
import { keepSaved, readSaved } from './offline.ts';
import { RunSheet } from './run-sheet.tsx';
import { savedDay } from './schedule.ts';
import { useData, usePreference, type Session } from './session.ts';
import { clock, cost, daysBetween, duration, longDate, moment, shortClock, signupText, useNow } from './time.ts';

export function Runs({ session, date, selected }: { session: Session; date: string; selected: number | null }) {
  const { data, error, savedAt, reload } = useData<Day>(`day?date=${date}`, session.token, (s) => savedDay(s, date));
  const [divisions, setDivisions] = useDivisions(session);
  const [only, setOnly] = usePreference<'open' | 'xb' | null>(session, 'only', null);
  const [search, setSearch] = useState('');

  const inDivision = useMemo(() => data?.runs.filter((r) => !divisions.length || (r.startDivision !== null && divisions.includes(r.startDivision))) ?? [], [data, divisions]);
  const shown = useMemo(
    () => inDivision.filter((r) => (search ? String(r.run).startsWith(search) : only === 'open' ? r.open : only === 'xb' ? r.extraBoard : true)),
    [inDivision, search, only]);
  const count = { open: inDivision.filter((r) => r.open).length, xb: inDivision.filter((r) => r.extraBoard).length };
  const toggle = (value: 'open' | 'xb') => setOnly(only === value ? null : value);

  useEffect(() => {
    // A mark-up that is newer than the saved schedule: save it again, so that the open runs are there offline too.
    if (!data || savedAt) return;
    void readSaved().then((s) => {
      const saved = s?.days.find((d) => d.date === date);
      if (saved && saved.markupConfirmedAt !== data.markupConfirmedAt) void keepSaved(session.token, { force: true });
    });
  }, [data, savedAt, date, session.token]);

  return (
    <div className="page">
      {data && <DayNote day={data} saved={savedAt !== null} />}
      {savedAt && <SavedNote at={savedAt} error={error} reload={reload} />}
      {error && !savedAt && <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p>}
      {!data && !error && <p className="notice">Loading runs…</p>}
      {data && !data.runs.length && <p className="notice">No runs for {longDate(date)}. {data.service || !data.signup ? 'No shake-up that covers this day has been loaded.' : 'The runbook of this shake-up is missing, or does not say which service runs that day.'}</p>}
      {data && data.runs.length > 0 && !shown.length && (
        <p className="notice">
          {search ? `No run starting with ${search} here on this day.` : only === 'open' && !data.markupConfirmedAt ? 'Open runs come from the mark-up, which is not in yet for this day.' : 'No runs match.'}{' '}
          <button type="button" className="quiet" onClick={() => { setSearch(''); setOnly(null); setDivisions([]); }}>Show all runs</button>
        </p>
      )}
      {data && shown.length > 0 ? <Timeline key={date} all={data.runs} runs={shown} date={date} selected={selected} /> : <div className="fill" />}
      <Controls view="runs" date={date}>
        <div className="filters">
          <DivisionPicker chosen={divisions} onChange={setDivisions} label="Divisions where the run starts" />
          <button type="button" className="chip open" aria-pressed={only === 'open'} onClick={() => toggle('open')}>Open {data?.markupConfirmedAt ? count.open : ''}</button>
          <button type="button" className="chip xb" aria-pressed={only === 'xb'} onClick={() => toggle('xb')}><span className="wide">Extra board </span><span className="narrow">XB </span>{data ? count.xb : ''}</button>
        </div>
        <input className="find" type="search" inputMode="numeric" placeholder="Run no." aria-label="Find a run by number" value={search} onChange={(e) => setSearch(e.target.value.replace(/\D/g, ''))} />
      </Controls>
      {selected && <RunSheet session={session} date={date} run={selected} onClose={() => { location.hash = link('runs', date); }} />}
    </div>
  );
}

/** Says that this is the saved copy. While the newest one is on its way, only if that takes long. */
function SavedNote({ at, error, reload }: { at: string; error: string | null; reload: () => void }) {
  return (
    <p className={`saved${error ? '' : ' waiting'}`} role="status">
      Saved copy from {moment(at)}. {error ? <>Newer open runs may be missing. <button type="button" className="quiet" onClick={reload}>Try again</button></> : 'Looking for changes…'}
    </p>
  );
}

const SERVICE = { weekday: 'weekday', saturday: 'Saturday', sunday: 'Sunday and holiday' };

function DayNote({ day, saved }: { day: Day; saved: boolean }) {
  return (
    <p className="daynote">
      {day.holiday && <strong>{day.holiday}. </strong>}
      {day.service && `${day.runs.length} runs, ${SERVICE[day.service]} service. `}
      {day.signup && `Shake-up ${signupText(day.signup)}. `}
      {day.markupConfirmedAt ? `Mark-up confirmed ${moment(day.markupConfirmedAt)}.` : saved ? 'No mark-up in the saved copy, so open runs are not shown.' : 'No mark-up for this day yet, so open runs are not shown.'}
    </p>
  );
}

/** Width of a minute, in rem: five minutes are 20 pixels apart. */
const MINUTE = 0.25;
/** Room for a box, in minutes. The text of the longest box is a little narrower. */
const BOX = 38;
const TICK = 15;
const rem = (minutes: number) => `${minutes * MINUTE}rem`;

function Timeline({ all, runs, date, selected }: { all: Run[]; runs: Run[]; date: string; selected: number | null }) {
  const now = useNow();
  // A run stays on the day it started, so just after midnight yesterday's late runs still have the line.
  const minute = daysBetween(date, now.date) * 1440 + now.seconds / 60;
  // The scale covers every start of the day, so that it does not jump when the filter changes.
  const from = Math.floor(Math.min(...all.map((r) => r.start)) / 60) * 60;
  const live = minute >= from && minute <= Math.max(...all.map((r) => r.end));
  const to = Math.ceil((Math.max(...all.map((r) => r.start), live ? minute : 0) + BOX) / TICK) * TICK;
  const ticks = Array.from({ length: (to - from) / TICK }, (_, i) => from + i * TICK);

  const scroller = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const settled = useRef({ timer: 0, top: 0 });

  /** What is on the screen: the first and last minute, and the first row that shows fully. */
  const view = () => {
    const { scrollLeft, scrollTop, clientWidth } = scroller.current!;
    const pixels = MINUTE * parseFloat(getComputedStyle(document.documentElement).fontSize);
    const rowHeight = (list.current!.firstElementChild as HTMLElement).offsetHeight;
    return { pixels, rowHeight, left: from + scrollLeft / pixels, right: from + (scrollLeft + clientWidth) / pixels, row: Math.min(Math.round(scrollTop / rowHeight), runs.length - 1) };
  };
  /** A box outside the view waits at the edge of its row. Mark it, because there it is not at its place on the scale. */
  const mark = () => {
    const { left, right, pixels } = view();
    const rows = [...list.current!.children] as HTMLElement[];
    const widths = rows.map((row) => (row.lastElementChild as HTMLElement).offsetWidth / pixels);
    runs.forEach((r, i) => {
      rows[i]!.dataset.off = r.start < left ? 'left' : r.start + widths[i]! > right ? 'right' : '';
    });
  };
  /** Moves the scale sideways to the runs in view, unless the first of them already has its place in the left half. */
  const follow = (behavior: ScrollBehavior) => {
    const { left, right, row, pixels } = view();
    const { start } = runs[row]!;
    if (start < left || start > (left + right) / 2) scroller.current!.scrollTo({ left: (start - from) * pixels - 8, behavior });
  };
  const onScroll = () => {
    mark();
    clearTimeout(settled.current.timer);
    settled.current.timer = window.setTimeout(() => {
      const top = scroller.current?.scrollTop;
      // Somebody who only moves sideways wants to look there.
      if (top === undefined || top === settled.current.top) return;
      settled.current.top = top;
      follow(matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');
    }, 120);
  };

  useLayoutEffect(() => {
    // Once, on opening the day: go to the run asked for, or to the runs that start about now.
    const wanted = runs.findIndex((r) => (runs.some((x) => x.run === selected) ? r.run === selected : live && r.start >= minute));
    if (wanted > 0) scroller.current!.scrollTop = (wanted - 1) * view().rowHeight;
    return () => clearTimeout(settled.current.timer);
  }, []);
  useLayoutEffect(() => {
    follow('instant');
    settled.current.top = scroller.current!.scrollTop;
    mark();
    addEventListener('resize', mark);
    return () => removeEventListener('resize', mark);
  }, [runs]);

  return (
    <section ref={scroller} className="timeline" tabIndex={0} onScroll={onScroll} aria-label={`Runs on ${longDate(date)} by start time`}>
      <div className="scale" style={{ width: rem(to - from) }}>
        <div className="axis" aria-hidden="true">
          {ticks.map((t) => <span key={t} className={t % 60 ? '' : 'full'} style={{ left: rem(t - from) }}>{t % 60 ? shortClock(t).slice(0, -1) : shortClock(t).replace(':00', '')}</span>)}
          {live && <time className="flag" style={{ left: `max(2.9rem, ${rem(minute - from)})` }}>{clock(Math.floor(minute)).replace(' ', `:${String(now.seconds % 60).padStart(2, '0')} `)}</time>}
        </div>
        {ticks.slice(1).map((t) => <i key={t} className={t % 60 ? 'tick' : 'tick full'} style={{ left: rem(t - from) }} />)}
        {live && <div className="now" style={{ left: rem(minute - from) }} aria-hidden="true" />}
        <ol ref={list}>
          {runs.map((r) => (
            <li key={r.run}>
              <i style={{ width: rem(r.start - from) }} />
              <a className={`run${r.open ? ' open' : r.extraBoard ? ' xb' : ''}${live && minute >= r.start ? ' done' : ''}`} href={link('runs', date, r.run)}>
                <span className="line"><b>{r.run}</b>{r.open && <em>Open</em>}{r.extraBoard && <em>XB</em>}<span>{cost(r.cost)}</span></span>
                <span className="line"><span><strong>{shortClock(r.start)}</strong>–{shortClock(r.end)}</span><span>{r.onDuty === null ? 'hours N/A' : duration(r.onDuty)}</span></span>
              </a>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
