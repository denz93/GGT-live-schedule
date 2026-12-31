import type { Day, Run, ShowUpRow } from '../../src/api/types.ts';
import { possibleRuns } from '../../src/assign.ts';
import { link } from './app.tsx';
import { Checked, Controls, DivisionPicker, useDivisions } from './controls.tsx';
import { LoadingShowUps } from './loading.tsx';
import { driverNote, RunSheet } from './run-sheet.tsx';
import { SavedNote, Unchecked } from './runs.tsx';
import { useData, type Session } from './session.ts';
import { clock, DIVISIONS, longDate, moment } from './time.ts';

export function ShowUps({ session, date, selected }: { session: Session; date: string; selected: number | null }) {
  const { data, error, at, savedAt, loading, reload } = useData<Day>(`day?date=${date}`, session.token);
  const [divisions, setDivisions] = useDivisions(session);
  const me = session.role === 'driver' ? session.driver.name : null;
  return (
    <div className="page">
      <div className="fill">
        {error && !data && <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p>}
        {!data && !error && <LoadingShowUps />}
        {data && savedAt && <SavedNote at={savedAt} error={error} reload={reload} />}
        {data && <Boards day={data} chosen={divisions} me={me} />}
        {data && !savedAt && <Checked at={at!} loading={loading} error={error} reload={reload} />}
      </div>
      <Controls view="show-ups" date={date}>
        <div className="filters"><DivisionPicker chosen={divisions} onChange={setDivisions} label="Divisions" /></div>
      </Controls>
      {selected && <RunSheet session={session} date={date} run={selected} day={data} possible={driverNote(data, data ? possibleRuns(data) : [], selected, data?.showUps.find((s) => s.name === me) ?? null)} onClose={() => { location.hash = link('show-ups', date); }} />}
    </div>
  );
}

function Boards({ day, chosen, me }: { day: Day; chosen: number[]; me: string | null }) {
  const shown = [...new Set(day.showUps.map((s) => s.division))].filter((d) => !chosen.length || chosen.includes(d));
  if (!day.markupConfirmedAt) return <p className="notice">No mark-up for {longDate(day.date)} yet. Show-up times appear here once somebody has uploaded it. <a href={link('upload', day.date)}>Upload it</a></p>;
  if (!day.showUps.length) return <p className="notice">This mark-up lists open runs only, no show-ups.</p>;
  const possible = possibleRuns(day);
  const runOf = new Map(possible.map((p) => [p.driver, p.run]));
  const left = day.runs.filter((r) => r.open && !possible.some((p) => p.run === r));
  return (
    <>
      <Unchecked day={day} />
      <p className="daynote">Mark-up from {moment(day.markupConfirmedAt)}. Drivers are in the order of the paper. A possible run follows from that order and the show-up time. The dispatcher decides.</p>
      {left.length > 0 && <p className="daynote">No driver left for {left.map((r) => `${r.run} (D${r.startDivision})`).join(', ')}.</p>}
      {!shown.length && <p className="notice">The mark-up has no show-ups for {chosen.toSorted().map((d) => `D${d}`).join(' or ')}.</p>}
      <div className="boards">
        {shown.map((d) => (
          <section key={d}>
            <h2>{DIVISIONS[d]} <small>D{d}</small></h2>
            <table>
              <thead><tr><th>Driver</th><th>Show up</th><th>Until</th><th>Possible run</th></tr></thead>
              {[...Map.groupBy(day.showUps.filter((s) => s.division === d), (s) => s.section)].map(([section, rows]) => (
                <tbody key={section}>{rows.map((s, i) => <Row key={i} row={s} mine={s.name === me} run={runOf.get(s)} date={day.date} />)}</tbody>
              ))}
            </table>
          </section>
        ))}
      </div>
    </>
  );
}

const STATUS = { off: 'Off', unavailable: 'Unavailable', blank: 'Nothing listed', show_up: '' };

function Row({ row, mine, run, date }: { row: ShowUpRow; mine: boolean; run: Run | undefined; date: string }) {
  return (
    <tr className={`${row.status}${mine ? ' mine' : ''}`}>
      <th scope="row">{row.name}{mine && <em className="tag you">You</em>}</th>
      {row.start !== null && row.end !== null ? <><td>{clock(row.start)}</td><td>{clock(row.end)}</td><td>{run && <><a href={link('show-ups', date, run.run)}>{run.run}</a>{run.startDivision !== row.division && ` D${run.startDivision}`}</>}</td></> : <td colSpan={3}>{STATUS[row.status]}</td>}
    </tr>
  );
}
