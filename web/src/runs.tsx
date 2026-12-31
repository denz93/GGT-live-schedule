import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Day, Run, ShowUpRow } from '../../src/api/types.ts';
import { NIGHT, possibleRuns } from '../../src/assign.ts';
import { costLevel, RANGES, type CostScale } from './analysis-data.ts';
import { link } from './app.tsx';
import { Controls, DivisionPicker, useDivisions } from './controls.tsx';
import { useCostScale } from './cost-scale.ts';
import { Bone, LoadingRuns } from './loading.tsx';
import { keepSaved, readSaved } from './offline.ts';
import { driverNote, RunSheet } from './run-sheet.tsx';
import { savedDay } from './schedule.ts';
import { useData, usePreference, type Session } from './session.ts';
import { clock, daysBetween, duration, longDate, moment, shortClock, shortDate, useNow } from './time.ts';

export function Runs({ session, date, selected }: { session: Session; date: string; selected: number | null }) {
  const { data, error, savedAt, reload } = useData<Day>(`day?date=${date}`, session.token, { read: (s) => savedDay(s, date) });
  const loading = !data && !error;
  const scale = useCostScale(session.token, data?.signup?.start ?? null);
  const [divisions, setDivisions] = useDivisions(session);
  const [only, setOnly] = usePreference<'open' | null>(session, 'only', null);
  const [search, setSearch] = useState('');

  const inDivision = useMemo(() => data?.runs.filter((r) => !divisions.length || (r.startDivision !== null && divisions.includes(r.startDivision))) ?? [], [data, divisions]);
  const shown = useMemo(
    () => inDivision.filter((r) => (search ? String(r.run).startsWith(search) : only === 'open' ? r.open : true)),
    [inDivision, search, only]);
  const open = inDivision.filter((r) => r.open).length;
  const possible = useMemo(() => (data ? possibleRuns(data) : []), [data]);
  const me = session.role === 'driver' ? session.driver.name : null;
  const myRow = (me !== null && data?.showUps.find((s) => s.name === me)) || null;
  const myRun = possible.find((p) => p.driver === myRow)?.run ?? null;

  useEffect(() => {
    // A mark-up that is newer than the saved schedule: save it again, so that the open runs are there offline too.
    if (!data || savedAt) return;
    void readSaved().then((s) => {
      const saved = s?.days.find((d) => d.date === date);
      if (saved && (data.markupConfirmedAt ?? '') > (saved.markupConfirmedAt ?? '')) void keepSaved(session.token, { force: true });
    });
  }, [data, savedAt, date, session.token]);

  return (
    <div className="page">
      <DayNote day={data} saved={savedAt !== null} loading={loading} />
      {me !== null && <MyDay day={data} saved={savedAt !== null} loading={loading} row={myRow} run={myRun} />}
      {savedAt && <SavedNote at={savedAt} error={error} reload={reload} />}
      {error && !savedAt && <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p>}
      {data && !data.runs.length && <p className="notice">No runs for {longDate(date)}. {data.service || !data.signup ? 'No shake-up that covers this day has been loaded.' : 'The runbook of this shake-up is missing, or does not say which service runs that day.'}</p>}
      {data && data.runs.length > 0 && !shown.length && (
        <p className="notice">
          {search ? `No run starting with ${search} here on this day.` : only === 'open' && !data.markupConfirmedAt ? 'Open runs come from the mark-up, which is not in yet for this day.' : 'No runs match.'}{' '}
          <button type="button" className="quiet" onClick={() => { setSearch(''); setOnly(null); setDivisions([]); }}>Show all runs</button>
        </p>
      )}
      {data && shown.length > 0 ? <Timeline key={date} all={data.runs} runs={shown} date={date} selected={selected} driver={me !== null} showUp={myRow?.status === 'show_up' ? myRow : null} mine={myRun?.run ?? null} scale={scale} /> : loading ? <LoadingRuns driver={me !== null} /> : <div className="fill" />}
      <Controls view="runs" date={date}>
        <div className="filters">
          <DivisionPicker chosen={divisions} onChange={setDivisions} label="Divisions where the run starts" />
          <button type="button" className="chip open" aria-pressed={only === 'open'} onClick={() => setOnly(only === 'open' ? null : 'open')}>Open <span className="count">{data?.markupConfirmedAt ? open : ''}</span></button>
        </div>
        <input className="find" type="search" inputMode="numeric" placeholder="Run no." aria-label="Find a run by number" value={search} onChange={(e) => setSearch(e.target.value.replace(/\D/g, ''))} />
      </Controls>
      {selected && <RunSheet session={session} date={date} run={selected} day={data} possible={driverNote(data, possible, selected, myRow)} onClose={() => { location.hash = link('runs', date); }} />}
    </div>
  );
}

/** The driver's own show-up and possible run. It is always there, so that the timeline does not move. */
function MyDay({ day, saved, loading, row, run }: { day: Day | null; saved: boolean; loading: boolean; row: ShowUpRow | null; run: Run | null }) {
  const text = () => {
    if (!day) return loading && <BlinkingLine w="14rem" />;
    if (!day.showUps.length) return saved ? 'Your show-up time needs a connection.' : day.markupConfirmedAt ? 'This mark-up lists no show-ups.' : 'Your show-up time comes with the mark-up.';
    if (!row) return 'Your name is not on this mark-up.';
    if (row.status === 'off') return 'You are off.';
    if (row.status === 'unavailable') return 'You are listed as unavailable.';
    if (row.status === 'blank') return 'The mark-up lists no show-up for you.';
    const showUp = `Show up ${shortClock(row.start!)}. `;
    if (!run) return `${showUp}No open run is left for you.`;
    const place = run.startDivision === row.division ? '' : ` at D${run.startDivision}`;
    return <>{showUp}<a href={link('runs', day.date, run.run)}>Possible run {run.run}</a>, {shortClock(run.start)}–{shortClock(run.end)}{place}</>;
  };
  return <p className="myday">{text()}</p>;
}

/** Says that this is the saved copy. While the newest one is on its way, only if that takes long. */
export function SavedNote({ at, error, reload }: { at: string; error: string | null; reload: () => void }) {
  return (
    <p className={`saved${error ? '' : ' waiting'}`} role="status">
      Saved copy from {moment(at)}. {error ? <>A newer mark-up may be missing. <button type="button" className="quiet" onClick={reload}>Try again</button></> : <span className="blink">Looking for changes…</span>}
    </p>
  );
}

/** Says that the mark-up is as a driver uploaded it. */
export function Unchecked({ day }: { day: Day }) {
  const points = day.markupUnchecked;
  if (typeof points !== 'number') return null;
  return <p className="unchecked">A driver uploaded this mark-up and the coordinator has not checked it yet. {points > 0 && `${points === 1 ? '1 point was' : `${points} points were`} unclear. `}Compare it with the paper.</p>;
}

const SERVICE = { weekday: 'weekday', saturday: 'Saturday', sunday: 'Sunday and holiday' };

const BlinkingLine = ({ w }: { w: string }) => <span className="blink late-in" aria-hidden="true"><Bone w={w} h=".75em" /></span>;

/** Keeps its room while the day is loading, so that the timeline does not move. */
function DayNote({ day, saved, loading }: { day: Day | null; saved: boolean; loading: boolean }) {
  if (!day) return <p className="daynote">{loading && <BlinkingLine w="min(20rem, 80%)" />}</p>;
  return (
    <p className="daynote">
      {day.holiday && <strong>{day.holiday}. </strong>}
      {day.service && `${day.runs.length} runs, ${SERVICE[day.service]} service. `}
      {day.signup && `Shake-up from ${shortDate(day.signup.start)}${day.signup.end ? ` to ${shortDate(day.signup.end)}` : ''}. `}
      {day.markupConfirmedAt ? `Mark-up from ${moment(day.markupConfirmedAt)}${typeof day.markupUnchecked === 'number' ? ', not checked by the coordinator yet' : ''}.` : saved ? 'No mark-up in the saved copy, so no open runs.' : 'No mark-up yet, so no open runs.'}
    </p>
  );
}

/** Width of a minute, in rem: five minutes are 20 pixels apart. */
const MINUTE = 0.25;
/** Room for a box, in minutes. The text of the longest box is a little narrower. */
const BOX = 38;
const TICK = 15;
/** Room for the left half of the word above the show-up, in minutes. */
const YOU = 6;
const motion = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');
const rem = (minutes: number) => `${minutes * MINUTE}rem`;

const Moon = ({ label }: { label?: string }) => <i className="moon" role={label && 'img'} aria-label={label} />;

interface TimelineProps {
  all: Run[];
  runs: Run[];
  date: string;
  selected: number | null;
  /** Whether a driver is logged in. Then the hours have a line for the show-up, also on days without one. */
  driver: boolean;
  showUp: ShowUpRow | null;
  /** The run this driver may get. */
  mine: number | null;
  /** What the runs of this shake-up cost. */
  scale: CostScale | null;
}

/** The cost in whole dollars, with an arrow when it is above the average of the shake-up. */
function Cost({ cost, scale }: { cost: string; scale: CostScale | null }) {
  return <span className="cost">{scale && Number(cost) > scale.average && <i role="img" aria-label="Above average" />}${Math.round(Number(cost))}</span>;
}

/** Fills up with the cost: one part for the cheapest fifth of the scale, all five for the most expensive one. */
function CostBar({ level }: { level: number }) {
  return <span className="cost-bar" role="img" aria-label={`Cost level ${level} of ${RANGES}`}>{Array.from({ length: RANGES }, (_, i) => <i key={i} className={i < level ? 'full' : ''} />)}</span>;
}

function Timeline({ all, runs, date, selected, driver, showUp, mine, scale }: TimelineProps) {
  const now = useNow();
  // A run stays on the day it started, so just after midnight yesterday's late runs still have the line.
  const minute = daysBetween(date, now.date) * 1440 + now.seconds / 60;
  // The scale covers every start of the day, so that it does not jump when the filter changes.
  const starts = [...all.map((r) => r.start), ...(showUp ? [showUp.start! - YOU] : [])];
  const from = Math.floor(Math.min(...starts) / 60) * 60;
  const live = minute >= from && minute <= Math.max(...all.map((r) => r.end));
  const to = Math.ceil((Math.max(...starts, live ? minute : 0) + BOX) / TICK) * TICK;
  const ticks = Array.from({ length: (to - from) / TICK }, (_, i) => from + i * TICK);

  const scroller = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  /** Where the present time is while it is not on the screen. */
  const [away, setAway] = useState<'left' | 'right' | null>(null);
  /** Where the last scrolling ended, and whether the page itself is scrolling now. */
  const rest = useRef({ timer: 0, top: 0, left: 0, own: false, touched: false, moved: false, from });

  /** What is on the screen: the first and last minute, and the first row that shows fully. */
  const view = () => {
    const { scrollLeft, scrollTop, clientWidth } = scroller.current!;
    const pixels = MINUTE * parseFloat(getComputedStyle(document.documentElement).fontSize);
    // Not `offsetHeight`: it is rounded, and over many rows that would push the row under the hours.
    const rowHeight = list.current!.firstElementChild!.getBoundingClientRect().height;
    return { pixels, rowHeight, left: from + scrollLeft / pixels, right: from + (scrollLeft + clientWidth) / pixels, row: Math.min(Math.round(scrollTop / rowHeight), runs.length - 1) };
  };
  /** Only runs whose box fits in the time on the screen are clear. Also finds out whether the present time is on the screen. */
  const mark = () => {
    const { left, right, pixels } = view();
    const rows = [...list.current!.children] as HTMLElement[];
    const widths = rows.map((row) => (row.lastElementChild as HTMLElement).offsetWidth / pixels);
    setAway(!live ? null : minute < left ? 'left' : minute > right ? 'right' : null);
    scroller.current!.classList.toggle('past', showUp !== null && showUp.start! < left);
    runs.forEach((r, i) => rows[i]!.classList.toggle('out', r.start < left || r.start + widths[i]! > right));
  };
  const scrollTo = (to: { left?: number; top?: number }, behavior: ScrollBehavior) => {
    const s = scroller.current!;
    const left = Math.max(0, Math.min(to.left ?? s.scrollLeft, s.scrollWidth - s.clientWidth));
    const top = Math.max(0, Math.min(to.top ?? s.scrollTop, s.scrollHeight - s.clientHeight));
    if (Math.abs(left - s.scrollLeft) < 2 && Math.abs(top - s.scrollTop) < 2) return;
    rest.current.own = behavior === 'smooth';
    s.scrollTo({ left, top, behavior });
    if (behavior === 'instant') Object.assign(rest.current, { top: s.scrollTop, left: s.scrollLeft });
  };
  /** The present time, and the runs that start next. */
  const present = () => {
    const { rowHeight, pixels } = view();
    const next = runs.findIndex((r) => r.start >= minute);
    return { top: (next < 0 ? runs.length - 1 : next) * rowHeight, left: (minute - TICK - from) * pixels };
  };
  const jump = () => {
    rest.current.moved = true;
    scrollTo(present(), motion());
    // The button goes away, so the keyboard goes on from the timeline.
    scroller.current!.focus({ preventScroll: true });
  };
  /** Moves the scale to the first row, but only if no clear box is on the screen: otherwise the timeline stays where it is. */
  const showTime = (behavior: ScrollBehavior) => {
    const { left, right, row, pixels, rowHeight } = view();
    const rows = Math.max(1, Math.floor((scroller.current!.clientHeight - scroller.current!.querySelector<HTMLElement>('.axis')!.offsetHeight) / rowHeight));
    if (runs.slice(row, row + rows).some((r) => r.start >= left && r.start + BOX <= right)) return;
    scrollTo({ left: (runs[row]!.start - from) * pixels - 8 }, behavior);
  };
  /** Moves the rows so that the first run in the time on the screen is right below the hours. There is room below the last row for that. */
  const showRuns = (behavior: ScrollBehavior) => {
    const { left, rowHeight } = view();
    const first = runs.findIndex((r) => r.start >= left);
    scrollTo({ top: (first < 0 ? runs.length - 1 : first) * rowHeight }, behavior);
  };
  const settle = () => {
    const [r, s] = [rest.current, scroller.current];
    if (!s || r.touched) return;
    const [down, aside] = [Math.abs(s.scrollTop - r.top), Math.abs(s.scrollLeft - r.left)];
    const { own } = r;
    Object.assign(r, { top: s.scrollTop, left: s.scrollLeft, own: false });
    if (own || (down < 2 && aside < 2)) return;
    // After moving sideways the rows follow to the runs of that time. A finger rarely moves straight, so a slanted movement counts too.
    (aside * 2 > down ? showRuns : showTime)(motion());
  };
  const wait = () => {
    clearTimeout(rest.current.timer);
    rest.current.timer = window.setTimeout(settle, 120);
  };
  const onScroll = () => { mark(); wait(); };
  const latestMark = useRef(mark);
  latestMark.current = mark;
  // Never move the page under a finger, and let the person interrupt a movement.
  const onTouchStart = () => Object.assign(rest.current, { touched: true, own: false, moved: true });
  const onTouchEnd = () => { rest.current.touched = false; wait(); };

  useLayoutEffect(() => {
    // A show-up before the first run makes the scale begin earlier. Keep the same time on the screen.
    scroller.current!.scrollLeft += (rest.current.from - from) * view().pixels;
    rest.current.from = from;
    showTime('instant');
    Object.assign(rest.current, { top: scroller.current!.scrollTop, left: scroller.current!.scrollLeft, own: false });
    mark();
    const again = () => { if (scroller.current) latestMark.current(); };
    addEventListener('resize', again);
    // The boxes get their real width only with the site's own font.
    void document.fonts.ready.then(again);
    return () => removeEventListener('resize', again);
  }, [runs, from]);
  // The present time moves off or onto the screen by itself too, and the cost bars can come a little later.
  useLayoutEffect(mark, [Math.floor(minute), live, scale]);
  useLayoutEffect(() => {
    // Once, on opening the day: go to the run asked for, or to the present time and the runs that start next.
    const asked = runs.find((r) => r.run === selected);
    if (asked || live) {
      const { rowHeight, pixels } = view();
      scrollTo(asked ? { top: runs.indexOf(asked) * rowHeight, left: (asked.start - TICK - from) * pixels } : present(), 'instant');
      mark();
    }
    return () => clearTimeout(rest.current.timer);
  }, []);
  useLayoutEffect(() => {
    mark();
    // Another day than today opens at the driver's show-up and possible run, unless the person has already moved the page.
    if (!showUp || live || selected || rest.current.moved) return;
    const { pixels, rowHeight, left, right } = view();
    const own = runs.findIndex((r) => r.run === mine);
    // The possible run comes first when both do not fit on the screen.
    const time = Math.max(showUp.start! - TICK, own < 0 ? 0 : runs[own]!.start + BOX + 2 - (right - left));
    const row = own < 0 ? runs.findIndex((r) => r.start >= showUp.start!) : own - 1;
    scrollTo({ left: (time - from) * pixels, top: (row < 0 ? runs.length - 1 : row) * rowHeight }, 'instant');
    mark();
  }, [showUp?.start, mine]);

  const time = clock(Math.floor(minute)).replace(' ', `:${String(now.seconds % 60).padStart(2, '0')} `);
  return (
    <section ref={scroller} className={`timeline${driver ? ' personal' : ''}`} tabIndex={0} onScroll={onScroll} onKeyDown={() => { rest.current.moved = true; }} onWheel={() => Object.assign(rest.current, { own: false, moved: true })} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd} aria-label={`Runs on ${longDate(date)} by start time`}>
      <div className="scale" style={{ width: rem(to - from) }}>
        {away && <div className={`jump ${away}`}><button type="button" aria-label="Go to the present time" onClick={jump}><span>Now {time}</span></button></div>}
        <div className="axis" aria-hidden="true">
          <div className="shifts">
            {from < NIGHT && <b style={{ width: rem(Math.min(to, NIGHT) - from) }}><span>Day runs</span></b>}
            {to > NIGHT && <b className="night"><span><Moon />Night runs, from 11:00a</span></b>}
          </div>
          {showUp && <b className="showup" style={{ left: rem(showUp.start! - from) }}>You</b>}
          {showUp && <b className="earlier">You</b>}
          {ticks.map((t) => <span key={t} className={t % 60 ? '' : 'full'} style={{ left: rem(t - from) }}>{t % 60 ? shortClock(t).slice(0, -1) : shortClock(t).replace(':00', '')}</span>)}
          {live && <time className="flag" style={{ left: `max(2.9rem, ${rem(minute - from)})` }}>{time}</time>}
        </div>
        {to > NIGHT && <div className="dusk" style={{ left: rem(Math.max(0, NIGHT - from)) }} aria-hidden="true" />}
        {ticks.slice(1).map((t) => <i key={t} className={t % 60 ? 'tick' : 'tick full'} style={{ left: rem(t - from) }} />)}
        {showUp && <div className="mine-from" style={{ left: rem(showUp.start! - from) }} aria-hidden="true" />}
        {live && <div className="now" style={{ left: rem(minute - from) }} aria-hidden="true" />}
        <ol ref={list}>
          {runs.map((r) => (
            <li key={r.run}>
              <i style={{ width: rem(r.start - from) }} />
              <a className={`run${r.start >= NIGHT ? ' night' : ''}${r.open ? ' open' : ''}${r.run === mine ? ' mine' : ''}${live && minute >= r.start ? ' done' : ''}`} href={link('runs', date, r.run)}>
                <span className="line"><b>{r.run}</b>{r.start >= NIGHT && <Moon label="Night run" />}{r.open && <em>{r.run === mine ? 'You?' : 'Open'}</em>}{r.cost !== null && <Cost cost={r.cost} scale={scale} />}</span>
                <span className="line"><span><strong>{shortClock(r.start)}</strong>–{shortClock(r.end)}</span>{r.onDuty !== null && <span>{duration(r.onDuty)}</span>}</span>
                {r.cost !== null && scale && <CostBar level={costLevel(r.cost, scale)} />}
              </a>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
