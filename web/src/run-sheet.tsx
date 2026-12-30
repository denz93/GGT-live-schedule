import { useEffect, useRef } from 'react';
import type { RunDetail, Segment } from '../../src/api/types.ts';
import { useData, type Session } from './session.ts';
import { clock, cost, divisionName, duration, longDate } from './time.ts';

/** Shorter pauses are ordinary waits between trips. */
const GAP_MIN = 20;

const KIND: Record<Segment['kind'], string> = {
  report: 'Report', sign_on: 'Sign on', turn_in: 'Turn in', trip: 'Route', deadhead: 'Bus without passengers', car: 'Company car', ride: 'Ride as passenger', das: 'Duties as assigned',
};

export function RunSheet({ session, date, run, onClose }: { session: Session; date: string; run: number; onClose: () => void }) {
  const { data, error } = useData<RunDetail>(`run?date=${date}&run=${run}`, session.token);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="sheet" aria-label={`Run ${run}`} onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <div className="sheet-body">
        <header>
          <h2>Run {run} {data?.open && <em className="tag open">Open</em>}{data?.extraBoard && <em className="tag xb">Extra board</em>}</h2>
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Close</button>
        </header>
        <p className="sub">{longDate(date)}</p>
        {error && <p className="error" role="alert">{error}</p>}
        {!data && !error && <p>Loading…</p>}
        {data && <Facts run={data} />}
        {data && !data.book && <p className="notice">This run is on the mark-up but not in the runbook, so no detail is available.</p>}
        {data?.book && <Steps segments={data.book.segments} />}
      </div>
    </dialog>
  );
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
      {changed && <p className="notice">The times above are from the mark-up. The runbook has {clock(run.book!.start)} to {clock(run.book!.end)}, and the steps below follow the runbook.</p>}
    </>
  );
}

function Steps({ segments }: { segments: Segment[] }) {
  return (
    <ol className="steps">
      {segments.map((s, i) => {
        const gap = i ? s.leave - segments[i - 1]!.arrive : 0;
        const [first, last] = [s.places[0], s.places.at(-1)];
        const between = s.places.slice(1, -1);
        return (
          <li key={i} className={s.kind}>
            {gap >= GAP_MIN && <p className="gap">{duration(gap)} with no work listed</p>}
            <div className="step">
              <time>{clock(s.leave)}{s.arrive !== s.leave && <><br />{clock(s.arrive)}</>}</time>
              <div>
                <strong>{KIND[s.kind]}{s.kind === 'trip' && ` ${s.route ?? ''}`}</strong>
                <span className="meta">{[s.kind !== 'trip' && s.route && `Route ${s.route}`, s.block && `Block ${s.block}`, s.trip && `Trip ${s.trip}`].filter(Boolean).join(' · ')}</span>
                {first && <p>{placeName(first)}{last && last !== first && last.code !== first.code && <> to {placeName(last)}</>}</p>}
                {between.length > 0 && <p className="via">via {between.map(placeName).join(', ')}</p>}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const placeName = (place: Segment['places'][number]) => `${place.name ?? place.code}${place.relief ? ' (relieved here)' : ''}`;
