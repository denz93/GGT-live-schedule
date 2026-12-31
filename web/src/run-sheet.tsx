import { useEffect, useRef } from 'react';
import type { Day, RunDetail, Segment, ShowUpRow } from '../../src/api/types.ts';
import type { Possible } from '../../src/assign.ts';
import { steps, type Step } from '../../src/steps.ts';
import { LoadingRun } from './loading.tsx';
import { savedRun } from './schedule.ts';
import { useData, type Session } from './session.ts';
import { clock, cost, divisionName, duration, longDate } from './time.ts';

export function RunSheet({ session, date, run, day, possible, onClose }: { session: Session; date: string; run: number; day: Day | null; /** Who may get it, if it is open. */ possible: string | null; onClose: () => void }) {
  const detail = useData<RunDetail>(`run?date=${date}&run=${run}`, session.token, { read: (s) => savedRun(s, date, run), enough: true });
  const { error } = detail;
  // The day is read more often than the detail, so it knows better whether the run is open and at which times.
  const data = detail.data && { ...detail.data, ...day?.runs.find((r) => r.run === run) };
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="sheet" aria-label={`Run ${run}`} onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div className="sheet-body">
        <header>
          <h2>Run {run} {data?.open && <em className="tag open">Open</em>}</h2>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Close</button>
        </header>
        <p className="sub">{longDate(date)}</p>
        {error && !data && <p className="error" role="alert">{error}</p>}
        {!data && !error && <LoadingRun />}
        {data?.open && possible && <p className="possible">{possible}</p>}
        {data && <Facts run={data} />}
        {data && !data.book && <p className="notice">This run is on the mark-up but not in the runbook, so no detail is available.</p>}
        {data?.book && <Steps segments={data.book.segments} />}
      </div>
    </dialog>
  );
}

/** Who may get an open run, for its detail. Null while the show-ups are not known. */
export function driverNote(day: Day | null, possible: Possible[], run: number, me: ShowUpRow | null): string | null {
  if (!day?.showUps.length) return null;
  const driver = possible.find((p) => p.run.run === run)?.driver;
  if (!driver) return 'No driver is left on the lists for this run.';
  return `${driver === me ? 'You may get this run' : `${driver.name} (D${driver.division}) may get this run`}, by the order of the lists. The dispatcher decides.`;
}

function Facts({ run }: { run: RunDetail }) {
  const routes = [...new Set(run.book?.segments.filter((s) => s.kind === 'trip' && s.route).map((s) => s.route!))];
  const changed = run.book && (run.book.start !== run.start || run.book.end !== run.end);
  const facts: [string, string][] = [
    ['Starts', `${clock(run.start)}, ${divisionName(run.startDivision)}`],
    ['Ends', `${clock(run.end)}${run.end >= 1440 ? ' next day' : ''}, ${divisionName(run.endDivision)}`],
    ['Total hours', run.onDuty === null ? 'N/A' : duration(run.onDuty)],
    ['Start to finish', duration(run.end - run.start)],
    ...(run.book ? [['Driving', duration(run.book.driving)], ['Paid hours', duration(run.book.paid)]] as [string, string][] : []),
    ['Cost', cost(run.cost)],
    ['Routes', routes.join(', ') || 'N/A'],
  ];
  return (
    <>
      <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {changed && <p className="notice">The times above are from the mark-up. The runbook has {clock(run.book!.start)} to {clock(run.book!.end)}, and the list below follows the runbook.</p>}
    </>
  );
}

const label = (s: Step) => {
  if (s.kind === 'route') return `Route ${s.route}`;
  if (s.kind === 'deadhead') return s.route === 'CAR' ? 'DH, by car' : 'DH, by bus';
  if (s.kind === 'passenger') return `DHP, ${s.route === 'CAR' ? 'by car' : `route ${s.route}`}`;
  return s.kind === 'layover' ? 'Layover' : 'Break';
};

function Steps({ segments }: { segments: Segment[] }) {
  const shown = steps(segments);
  if (!shown.length) return <p className="notice">The runbook lists no routes for this run.</p>;
  return (
    <ol className="steps">
      {shown.map((s, i) => (
        <li key={i} className={s.kind}>
          <time>{clock(s.from)} – {clock(s.to)}</time>
          <strong>{label(s)}</strong>
          <span>{duration(s.minutes)}</span>
        </li>
      ))}
    </ol>
  );
}
