import { useState } from 'react';
import type { Analysis as Answer, AnalysisSignup } from '../../src/api/types.ts';
import { analyse, costRanges, trend, type CostRange, type Figures, type Period } from './analysis-data.ts';
import { Checked } from './controls.tsx';
import { LoadingAnalysis } from './loading.tsx';
import { SavedNote } from './runs.tsx';
import { useData, usePreference, type Session } from './session.ts';
import { duration, formatDate, pacificNow, shortDate } from './time.ts';

const PERIODS: [Period, string, string][] = [
  ['week', 'Full week', 'A normal week without holidays. A run counts once for every day it operates.'],
  ['weekday', 'Weekday', 'Each weekday run counts once.'],
  ['saturday', 'Saturday', 'Each Saturday run counts once.'],
  ['sunday', 'Sunday', 'Each Sunday and holiday run counts once.'],
];

const round = (value: number, step: number) => Math.round(value / step) * step;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const dollars = (value: number) => usd.format(value);
/** What the numbers are rounded to, so that they are easy to compare: dollars and minutes. */
const TOTAL_STEP = 100;
const MINUTES_STEP = 10;
const total = (value: number) => dollars(round(value, TOTAL_STEP));
const minutes = (value: number) => duration(round(value, MINUTES_STEP));
const fullDate = (date: string) => formatDate(date, { month: 'short', day: 'numeric', year: 'numeric' });
const rangeText = (r: CostRange) => `${dollars(r.from)} – ${dollars(r.to)}`;

type Shakeup = AnalysisSignup & { figures: Figures };
/** The starts of the two shake-ups to compare. Null follows the newest ones. */
type Pair = [string | null, string | null];

export function Analysis({ session }: { session: Session }) {
  const { data, error, at, savedAt, loading, reload } = useData<Answer>('analysis', session.token);
  const [period, setPeriod] = usePreference<Period>(session, 'analysis-period', 'week');
  const [chosen, setChosen] = usePreference<Pair>(session, 'analysis-pair', [null, null]);
  const [table, setTable] = usePreference(session, 'analysis-table', false);
  const controls = (
    <section className="controls" aria-label="Days to count">
      <div className="segments" role="group" aria-label="Days to count">
        {PERIODS.map(([p, label]) => <button key={p} type="button" aria-pressed={p === period} onClick={() => setPeriod(p)}>{label}</button>)}
      </div>
    </section>
  );
  if (!data) return error ? <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p> : <div className="page"><div className="fill"><LoadingAnalysis /></div>{controls}</div>;
  if (!data.signups.length) return <p className="notice">No runbook has been loaded yet. The analysis appears here with the first one.</p>;

  const ranges = costRanges(data.signups.map((s) => s.runs));
  const shakeups = data.signups.map((s) => ({ ...s, figures: analyse(s.runs, period, ranges) }));
  const without = shakeups.at(-1)!.figures.runs - shakeups.at(-1)!.figures.paidRuns;
  return (
    <div className="page">
      <div className="fill">
        <div className="analysis">
          <h1>Shake-up analysis</h1>
          <p className="sub">{PERIODS.find(([p]) => p === period)![2]}</p>
          <div className="charts">
            <History title="Total cost" shakeups={shakeups} value={(f) => (f.paidRuns ? f.total : null)} format={total} step={TOTAL_STEP}
              note={`All runs together, at the highest pay rate.${without ? ` Leaves out ${without} without a cost in the newest runbook.` : ''}`} />
            <History title="Average cost per run" shakeups={shakeups} value={(f) => f.average} format={dollars} step={1} note="Only runs with a cost in the runbook." />
          </div>
          {ranges.length > 0 && <Ranges shakeups={shakeups} ranges={ranges} chosen={chosen} onChoose={setChosen} />}
          <div className="charts">
            <History title="Average break per run" shakeups={shakeups} value={(f) => f.breakMin} format={minutes} step={MINUTES_STEP} note="30 minutes or more between two buses. A run without a break counts as 0." />
            <History title="Average drive time per run" shakeups={shakeups} value={(f) => f.driveMin} format={minutes} step={MINUTES_STEP} note="Routes and deadheads by bus. Leaves out deadheads by car and riding along." />
          </div>
          <Table shakeups={shakeups} ranges={ranges} open={table} onToggle={setTable} />
          {savedAt ? <SavedNote at={savedAt} error={error} reload={reload} /> : <Checked at={at!} loading={loading} error={error} reload={reload} />}
        </div>
      </div>
      {controls}
    </div>
  );
}

/** The line is drawn over at least this part of the highest value, so that tiny changes look tiny. */
const LINE_SPAN = 0.03;

/**
 * One column for each shake-up, all from zero, and above them the same values as a line over a narrow scale, because the
 * columns hardly differ in height. All shake-ups fit side by side. If that leaves no room for every value, the chosen
 * column shows its own.
 */
function History({ title, note, shakeups, value, format, step }: { title: string; note: string; shakeups: Shakeup[]; value: (f: Figures) => number | null; format: (v: number) => string; /** What the shown values are rounded to. */ step: number }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const today = pacificNow().date;
  const values = shakeups.map((s) => value(s.figures));
  const known = values.filter((v) => v !== null);
  const top = Math.max(...known, 0) || 1;
  const last = values.at(-1) ?? null;
  const before = values.at(-2) ?? null;
  const picked = shakeups.some((s) => s.start === chosen) ? chosen : shakeups.at(-1)!.start;

  const fit = trend(values);
  const middle = (Math.max(...known) + Math.min(...known)) / 2;
  const span = Math.max(Math.max(...known) - Math.min(...known), top * LINE_SPAN);
  const x = (i: number) => ((i + 0.5) / shakeups.length) * 100;
  const y = (v: number) => 50 - ((v - middle) / span) * 76;
  return (
    <figure className="chart">
      <figcaption>
        <h2>{title}</h2>
        {fit && <p className="direction"><span aria-hidden="true">{fit.direction === 'up' ? '↗' : fit.direction === 'down' ? '↘' : '→'}</span> {fit.direction === 'flat' ? 'No clear trend' : `Trending ${fit.direction}, ${Math.abs(fit.percent).toFixed(1)}%`} since {fullDate(shakeups[fit.first]!.start)}</p>}
        {last !== null && before !== null && <p>{change(last, before, format, step)} since {fullDate(shakeups.at(-2)!.start)}</p>}
      </figcaption>
      <ol className="columns" aria-label={`${title} by shake-up`}>
        {fit && (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={values.flatMap((v, i) => (v === null ? [] : `${x(i)},${y(v)}`)).join(' ')} />
            <line className="fit" x1={x(fit.first)} y1={y(fit.from)} x2={x(fit.last)} y2={y(fit.to)} />
          </svg>
        )}
        {shakeups.map((s, i) => {
          const v = values[i]!;
          return (
            <li key={s.start}>
              <button type="button" aria-pressed={s.start === picked} onClick={() => setChosen(s.start)}>
                {fit && <span className="point">{v !== null && <i style={{ top: `${y(v)}%` }} />}</span>}
                <span className="plot">
                  <b>{v === null ? 'N/A' : format(v)}</b>
                  <i style={{ height: `${((v ?? 0) / top) * 100}%` }} />
                </span>
                <span className="when">{shortDate(s.start)}<small>{s.start.slice(0, 4)}<em>{s.start > today ? 'next' : !s.end || s.end >= today ? 'now' : ''}</em></small></span>
              </button>
            </li>
          );
        })}
      </ol>
      {fit && <p className="keys"><span><i /> Each shake-up, zoomed in</span><span><i className="fit" /> Trend</span></p>}
      <p className="note">{note}</p>
    </figure>
  );
}

/** The difference of the two values as they are shown, so that it agrees with the columns. */
function change(now: number, before: number, format: (v: number) => string, step: number): string {
  if (now === before) return 'No change';
  const size = Math.abs(Math.round(now / step) - Math.round(before / step)) * step;
  const percent = before ? ` (${Math.abs(((now - before) / before) * 100).toFixed(1)}%)` : '';
  return `${now > before ? 'Up' : 'Down'} ${size ? format(size) : 'slightly'}${percent}`;
}

/** Two shake-ups side by side. The newest and the one before it, until somebody chooses others. */
function Ranges({ shakeups, ranges, chosen, onChoose }: { shakeups: Shakeup[]; ranges: CostRange[]; chosen: Pair; onChoose: (pair: Pair) => void }) {
  const find = (start: string | null, fallback: number) => shakeups.find((s) => s.start === start) ?? shakeups.at(fallback);
  const pair = [find(chosen[0], -2), find(chosen[1], -1)].filter((s) => s !== undefined);
  const shown = shakeups.length > 1 ? pair : pair.slice(-1);
  const top = Math.max(...shown.flatMap((s) => s.figures.counts)) || 1;
  const pick = (i: number, start: string) => onChoose(i ? [chosen[0], start] : [start, chosen[1]]);
  return (
    <figure className="chart ranges">
      <figcaption>
        <h2>Runs by cost</h2>
        <div className="pair">
          {shown.map((s, i) => (
            <label key={i}><i className={`series${i + 1}`} />
              {shown.length > 1
                ? <select aria-label={i ? 'Compare with' : 'Shake-up'} value={s.start} onChange={(e) => pick(i, e.target.value)}>{shakeups.map((x) => <option key={x.start} value={x.start}>{fullDate(x.start)}</option>)}</select>
                : fullDate(s.start)}
            </label>
          ))}
        </div>
      </figcaption>
      <ol>
        {ranges.map((r, i) => {
          const difference = shown.length > 1 ? shown[1]!.figures.counts[i]! - shown[0]!.figures.counts[i]! : null;
          return (
            <li key={r.from}>
              <p><strong>{rangeText(r)}</strong>{difference !== null && <span>{difference ? `${Math.abs(difference)} ${difference > 0 ? 'more' : 'fewer'}` : 'Same'}</span>}</p>
              {shown.map((s, k) => (
                <div className="bar" key={k}>
                  <i className={`series${k + 1}`} style={{ width: `calc((100% - 3rem) * ${s.figures.counts[i]! / top})` }} />
                  <b><span className="hidden">{fullDate(s.start)}: </span>{s.figures.counts[i]}</b>
                </div>
              ))}
            </li>
          );
        })}
      </ol>
      <p className="note">Equal ranges that cover the lowest to the highest run cost of all shake-ups, with limits at multiples of $5. A cost exactly between two ranges counts in the higher one. The ranges stay the same whichever days are counted. Runs without a cost are left out.</p>
    </figure>
  );
}

function Table({ shakeups, ranges, open, onToggle }: { shakeups: Shakeup[]; ranges: CostRange[]; open: boolean; onToggle: (open: boolean) => void }) {
  const show = (v: number | null, format: (v: number) => string) => (v === null ? 'N/A' : format(v));
  return (
    <details className="chart" open={open} onToggle={(e) => { if (e.currentTarget.open !== open) onToggle(e.currentTarget.open); }}>
      <summary>All numbers in a table</summary>
      <div className="wide-table">
        <table>
          <thead><tr><th>Shake-up</th><th>Runs</th><th>With a cost</th><th>Total cost</th><th>Average cost</th><th>Average break</th><th>Average drive</th>{ranges.map((r) => <th key={r.from}>{rangeText(r)}</th>)}</tr></thead>
          <tbody>
            {shakeups.toReversed().map(({ start, figures: f }) => (
              <tr key={start}>
                <th scope="row">{fullDate(start)}</th><td>{f.runs}</td><td>{f.paidRuns}</td><td>{f.paidRuns ? total(f.total) : 'N/A'}</td>
                <td>{show(f.average, dollars)}</td><td>{show(f.breakMin, minutes)}</td><td>{show(f.driveMin, minutes)}</td>
                {f.counts.map((c, i) => <td key={i}>{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
