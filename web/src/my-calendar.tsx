import type { Plan, PlanDay } from '../../src/api/types.ts';
import { LoadingMonth } from './loading.tsx';
import { link } from './app.tsx';
import { useData, type Session } from './session.ts';
import { addDays, clock, formatDate, longDate, shortClock, useNow } from './time.ts';

const SOURCE = { markup: 'mark-up', board: 'hold-down list', bid: 'bid result' };

function describe(day: PlanDay): string {
  switch (day.kind) {
    case 'show_up': return `Show up at ${clock(day.start!)}, until ${clock(day.end!)}`;
    case 'run': return `Run ${day.run}, ${clock(day.start!)} to ${clock(day.end!)}`;
    case 'off': return 'Day off';
    case 'unavailable': return 'Unavailable';
    case 'board': return 'On the extra board, nothing assigned yet';
    case 'unknown': return 'Not known yet';
  }
}

export function MyCalendar({ session, date }: { session: Session; date: string }) {
  const today = useNow().date;
  const month = date.slice(0, 7);
  const first = `${month}-01`;
  const start = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  const nextMonth = `${addDays(first, 31).slice(0, 7)}-01`;
  const lastDay = addDays(nextMonth, -1);
  const end = addDays(lastDay, 6 - new Date(`${lastDay}T00:00:00Z`).getUTCDay());
  const { data, error, reload } = useData<Plan>(`plan?from=${start}&to=${end}`, session.token);
  // Today and tomorrow may be outside the month on the screen.
  const soon = useData<Plan>(`plan?from=${today}&to=${addDays(today, 1)}`, session.token).data;

  return (
    <div className="mine-page">
      <section className="soon" aria-label="Today and tomorrow">
        {soon?.days.map((d, i) => (
          <a key={d.date} href={target(d)} className={`card ${d.kind === 'run' ? 'work' : d.kind}`}>
            <span>{i ? 'Tomorrow' : 'Today'}, {longDate(d.date)}</span>
            <strong>{describe(d)}</strong>
            <small>{[d.holiday, d.source && `From the ${SOURCE[d.source]}`].filter(Boolean).join('. ')}</small>
          </a>
        ))}
      </section>
      {data && !data.nameConfirmed && <p className="notice">Your name is written differently on the hold-down list or mark-up, and the coordinator has not matched it yet. Some days may be missing here.</p>}
      <div className="monthbar">
        <a href={link('mine', `${addDays(first, -1).slice(0, 7)}-01`)} aria-label="Month before">‹</a>
        <h2>{formatDate(first, { month: 'long', year: 'numeric' })}</h2>
        <a href={link('mine', nextMonth)} aria-label="Month after">›</a>
      </div>
      {error && <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p>}
      {!data && !error && <LoadingMonth />}
      {data && (
        <ol className="month">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <li key={d} className="weekday" aria-hidden="true">{d}</li>)}
          {data.days.map((d) => (
            <li key={d.date} className={d.date.startsWith(month) ? '' : 'outside'}>
              <a href={target(d)} className={`cell ${d.kind === 'run' ? 'work' : d.kind}${d.date === today ? ' today' : ''}`} aria-label={`${longDate(d.date)}: ${describe(d)}${d.holiday ? `. ${d.holiday}` : ''}`}>
                <b>{Number(d.date.slice(8))}</b>
                <Cell day={d} />
                {d.holiday && <small className="holiday">{d.holiday}</small>}
              </a>
            </li>
          ))}
        </ol>
      )}
      <p className="daynote">The mark-up wins over the hold-down list, which wins over the bid result. The dispatcher has the final word.</p>
    </div>
  );
}

const target = (day: PlanDay) => (day.kind === 'show_up' ? link('show-ups', day.date) : link('runs', day.date, day.run ?? undefined));

function Cell({ day }: { day: PlanDay }) {
  if (day.kind === 'show_up') return <span>Show<br />{shortClock(day.start!)}</span>;
  if (day.kind === 'run') return <span>Run {day.run}<br />{shortClock(day.start!)}</span>;
  return <span>{{ off: 'Off', unavailable: 'Away', board: 'XB', unknown: '–' }[day.kind]}</span>;
}
