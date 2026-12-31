import { useState } from 'react';
import type { Board, BoardEntry, Markup, OpenRun, ShowUp } from '../../src/import/types.ts';
import { parseClock } from '../../src/import/values.ts';
import { DIVISIONS, paperTime } from './time.ts';

const replace = <T,>(rows: T[], index: number, change: Partial<T>) => rows.map((r, i) => (i === index ? { ...r, ...change } : r));
const without = <T,>(rows: T[], index: number) => rows.filter((_, i) => i !== index);

/** A time, typed as `437a`, `4:37a` or `16:37`. An end can be after midnight, so it needs the start as `after`. While it cannot be read it is null, which the server refuses. */
function TimeInput({ value, label, after = null, onChange }: { value: number | null; label: string; after?: number | null; onChange: (value: number | null) => void }) {
  const [text, setText] = useState(paperTime(value));
  return (
    <input
      className="time" aria-label={label} value={text} spellCheck={false} autoCapitalize="none" aria-invalid={parseClock(text) === null}
      onChange={(e) => { setText(e.target.value); onChange(parseClock(e.target.value, after)); }}
    />
  );
}

function NumberInput({ value, label, onChange }: { value: number | null; label: string; onChange: (value: number | null) => void }) {
  return <input className="number" aria-label={label} inputMode="numeric" value={value || ''} aria-invalid={!value} onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '')) || null)} />;
}

function DivisionSelect({ value, label, onChange }: { value: number | null; label: string; onChange: (value: number) => void }) {
  return <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))}>{!value && <option value="" />}{Object.keys(DIVISIONS).map((d) => <option key={d} value={d}>D{d}</option>)}</select>;
}

/** Rows get a number of their own, so that removing one does not mix up the text being typed in the others. */
let lastKey = 0;
type Keyed<T> = T & { key: number };
const keyed = <T,>(rows: T[]): Keyed<T>[] => rows.map((r) => ({ ...r, key: ++lastKey }));

export function MarkupEditor({ data, onChange }: { data: Markup; onChange: (data: Markup) => void }) {
  const [open, setOpen] = useState(() => keyed(data.openRuns));
  const [ups, setUps] = useState(() => keyed(data.showUps));
  const changeOpen = (rows: Keyed<OpenRun>[]) => { setOpen(rows); onChange({ ...data, openRuns: rows }); };
  const changeUps = (rows: Keyed<ShowUp>[]) => { setUps(rows); onChange({ ...data, showUps: rows }); };

  return (
    <>
      <label className="field">Date of the mark-up<input type="date" value={data.serviceDate} onChange={(e) => onChange({ ...data, serviceDate: e.target.value })} /></label>
      <h2>Open runs ({open.length})</h2>
      <table>
        <thead><tr><th>Run</th><th>From</th><th>Start</th><th>End</th><th>To</th><th /></tr></thead>
        <tbody>
          {open.map((r, i) => (
            <tr key={r.key}>
              <td><NumberInput label="Run" value={r.run} onChange={(run) => changeOpen(replace(open, i, { run: run ?? 0 }))} /></td>
              <td><DivisionSelect label="From division" value={r.fromDivision} onChange={(fromDivision) => changeOpen(replace(open, i, { fromDivision }))} /></td>
              <td><TimeInput label="Start" value={r.start} onChange={(start) => changeOpen(replace(open, i, { start: start as number }))} /></td>
              <td><TimeInput label="End" value={r.end} after={r.start} onChange={(end) => changeOpen(replace(open, i, { end: end as number }))} /></td>
              <td><DivisionSelect label="To division" value={r.toDivision} onChange={(toDivision) => changeOpen(replace(open, i, { toDivision }))} /></td>
              <td><button type="button" className="quiet" aria-label={`Remove run ${r.run}`} onClick={() => changeOpen(without(open, i))}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="quiet" onClick={() => changeOpen([...open, { key: ++lastKey, run: 0, fromDivision: 1, toDivision: 1, start: null as never, end: null as never }])}>Add an open run</button>

      {[...new Set(ups.map((s) => s.division))].map((division) => (
        <div key={division}>
          <h2>{DIVISIONS[division]} show-ups</h2>
          <table>
            <thead><tr><th>Driver</th><th>Status</th><th>Start</th><th>End</th><th /></tr></thead>
            <tbody>
              {ups.map((s, i) => s.division === division && (
                <tr key={s.key}>
                  <td><input className="name" aria-label="Driver" value={s.name} spellCheck={false} onChange={(e) => changeUps(replace(ups, i, { name: e.target.value }))} /></td>
                  <td>
                    <select aria-label="Status" value={s.status} onChange={(e) => changeUps(replace(ups, i, { status: e.target.value as ShowUp['status'] }))}>
                      <option value="show_up">Show up</option><option value="off">Off</option><option value="unavailable">Unavailable</option><option value="blank">Nothing</option>
                    </select>
                  </td>
                  {s.status === 'show_up' ? (
                    <>
                      <td><TimeInput label="Start" value={s.start} onChange={(start) => changeUps(replace(ups, i, { start }))} /></td>
                      <td><TimeInput label="End" value={s.end} after={s.start} onChange={(end) => changeUps(replace(ups, i, { end }))} /></td>
                    </>
                  ) : <td colSpan={2} />}
                  <td><button type="button" className="quiet" aria-label={`Remove ${s.name}`} onClick={() => changeUps(without(ups, i))}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <button type="button" className="quiet" onClick={() => changeUps([...ups, { key: ++lastKey, division: ups.at(-1)?.division ?? 1, position: 0, section: ups.at(-1)?.section ?? 1, name: '', status: 'show_up', code: null, start: null, end: null }])}>Add a driver</button>
    </>
  );
}

const STATES: [BoardEntry['status'], string][] = [['available', 'On the board'], ['hold_down', 'Hold-down'], ['nights', 'Nights'], ['other_division', 'Other division'], ['unavailable', 'Unavailable']];
const DAYS_OFF = ['SS', 'SM', 'MT', 'TW', 'WT', 'TF', 'FS'].flatMap((d) => [d, `${d}H`]);

export function BoardEditor({ data, onChange }: { data: Board; onChange: (data: Board) => void }) {
  const [rows, setRows] = useState(() => keyed(data.entries));
  const change = (next: Keyed<BoardEntry>[]) => { setRows(next); onChange({ ...data, entries: next }); };
  const tables = [...new Set(rows.map((r) => `${r.division}/${r.nightBoard ? 'n' : 'd'}`))];
  return (
    <>
      <label className="field">Date of the list<input type="date" value={data.listDate} onChange={(e) => onChange({ ...data, listDate: e.target.value })} /></label>
      <p>For an absence, only “Unavailable” and the last day are kept. Do not write the reason anywhere.</p>
      {tables.map((t) => {
        const division = Number(t[0]);
        const nightBoard = t.endsWith('n');
        return (
          <div key={t}>
            <h2>{DIVISIONS[division]}{nightBoard && ', night board'}</h2>
            <table>
              <thead><tr><th>No.</th><th>Driver</th><th>Off</th><th>Status</th><th>Run or place</th><th>Last day</th><th /></tr></thead>
              <tbody>
                {rows.map((r, i) => r.division === division && r.nightBoard === nightBoard && (
                  <tr key={r.key}>
                    <td><NumberInput label="Number" value={r.position} onChange={(position) => change(replace(rows, i, { position: position ?? 0 }))} /></td>
                    <td><input className="name" aria-label="Driver" value={r.name} spellCheck={false} onChange={(e) => change(replace(rows, i, { name: e.target.value }))} /></td>
                    <td><select aria-label="Days off" value={r.daysOff ?? ''} onChange={(e) => change(replace(rows, i, { daysOff: e.target.value || null }))}><option value="" />{DAYS_OFF.map((d) => <option key={d}>{d}</option>)}</select></td>
                    <td><select aria-label="Status" value={r.status} onChange={(e) => change(replace(rows, i, { status: e.target.value as BoardEntry['status'] }))}>{STATES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></td>
                    <td>
                      {r.status === 'hold_down' && <NumberInput label="Run" value={r.holdDownRun} onChange={(holdDownRun) => change(replace(rows, i, { holdDownRun }))} />}
                      {r.status === 'other_division' && <DivisionSelect label="Other division" value={r.otherDivision} onChange={(otherDivision) => change(replace(rows, i, { otherDivision }))} />}
                    </td>
                    <td>{(r.status === 'hold_down' || r.status === 'unavailable') && <input type="date" aria-label="Last day, empty for until further notice" value={r.until ?? ''} onChange={(e) => change(replace(rows, i, { until: e.target.value || null, untilFurtherNotice: !e.target.value }))} />}</td>
                    <td><button type="button" className="quiet" aria-label={`Remove ${r.name}`} onClick={() => change(without(rows, i))}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className="quiet" onClick={() => change([...rows, { key: ++lastKey, division, nightBoard, position: Math.max(0, ...rows.filter((r) => r.division === division && r.nightBoard === nightBoard).map((r) => r.position)) + 1, name: '', daysOff: null, status: nightBoard ? 'nights' : 'available', holdDownRun: null, otherDivision: null, until: null, untilFurtherNotice: false }])}>Add a driver</button>
          </div>
        );
      })}
    </>
  );
}
