import type { Day, ShowUpRow } from '../../src/api/types.ts';
import { Controls, DivisionPicker, useDivisions } from './controls.tsx';
import { useData, type Session } from './session.ts';
import { clock, DIVISIONS, longDate, moment } from './time.ts';

export function ShowUps({ session, date }: { session: Session; date: string }) {
  const { data, error, reload } = useData<Day>(`day?date=${date}`, session.token);
  const [divisions, setDivisions] = useDivisions(session);
  return (
    <div className="page">
      <div className="fill">
        {error && !data && <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p>}
        {!data && !error && <p className="notice">Loading show-ups…</p>}
        {data && <Boards day={data} chosen={divisions} me={session.role === 'driver' ? session.driver.name : null} />}
      </div>
      <Controls view="show-ups" date={date}>
        <div className="filters"><DivisionPicker chosen={divisions} onChange={setDivisions} label="Divisions" /></div>
      </Controls>
    </div>
  );
}

function Boards({ day, chosen, me }: { day: Day; chosen: number[]; me: string | null }) {
  const shown = [...new Set(day.showUps.map((s) => s.division))].filter((d) => !chosen.length || chosen.includes(d));
  if (!day.markupConfirmedAt) return <p className="notice">No mark-up for {longDate(day.date)} yet. Show-up times appear here once the coordinator has uploaded it.</p>;
  if (!day.showUps.length) return <p className="notice">This mark-up lists open runs only, no show-ups.</p>;
  return (
    <>
      <p className="daynote">Mark-up confirmed {moment(day.markupConfirmedAt)}. Drivers are in the order of the paper.</p>
      {!shown.length && <p className="notice">The mark-up has no show-ups for {chosen.toSorted().map((d) => `D${d}`).join(' or ')}.</p>}
      <div className="boards">
        {shown.map((d) => (
          <section key={d}>
            <h2>{DIVISIONS[d]} <small>D{d}</small></h2>
            <table>
              <thead><tr><th>Driver</th><th>Show up</th><th>Until</th></tr></thead>
              {[...Map.groupBy(day.showUps.filter((s) => s.division === d), (s) => s.section)].map(([section, rows]) => (
                <tbody key={section}>{rows.map((s, i) => <Row key={i} row={s} mine={s.name === me} />)}</tbody>
              ))}
            </table>
          </section>
        ))}
      </div>
    </>
  );
}

const STATUS = { off: 'Off', unavailable: 'Unavailable', blank: 'Nothing listed', show_up: '' };

function Row({ row, mine }: { row: ShowUpRow; mine: boolean }) {
  return (
    <tr className={`${row.status}${mine ? ' mine' : ''}`}>
      <th scope="row">{row.name}{mine && <em className="tag you">You</em>}</th>
      {row.start !== null && row.end !== null ? <><td>{clock(row.start)}</td><td>{clock(row.end)}</td></> : <td colSpan={2}>{STATUS[row.status]}</td>}
    </tr>
  );
}
