import type { Day, ShowUpRow } from '../../src/api/types.ts';
import { useData, usePreference, type Session } from './session.ts';
import { clock, DIVISIONS, longDate, moment } from './time.ts';

export function ShowUps({ session, date }: { session: Session; date: string }) {
  const { data, error, reload } = useData<Day>(`day?date=${date}`, session.token);
  const [division, setDivision] = usePreference<number | null>(session, 'division', null);
  const me = session.role === 'driver' ? session.driver.name : null;
  const divisions = [...new Set(data?.showUps.map((s) => s.division))];
  const shown = division && divisions.includes(division) ? [division] : divisions;

  if (error && !data) return <p className="notice error" role="alert">{error} <button type="button" className="quiet" onClick={reload}>Try again</button></p>;
  if (!data) return <p className="notice">Loading show-ups…</p>;
  if (!data.markupConfirmedAt) return <p className="notice">No mark-up for {longDate(date)} yet. Show-up times appear here once the coordinator has uploaded it.</p>;
  if (!data.showUps.length) return <p className="notice">This mark-up lists open runs only, no show-ups.</p>;
  return (
    <div className="showups">
      <p className="daynote">Mark-up confirmed {moment(data.markupConfirmedAt)}. Drivers are in the order of the paper.</p>
      {divisions.length > 1 && (
        <div className="filters"><div className="segments" role="group" aria-label="Division">
          <button type="button" aria-pressed={shown.length > 1} onClick={() => setDivision(null)}>All</button>
          {divisions.map((d) => <button key={d} type="button" aria-pressed={shown.length === 1 && shown[0] === d} onClick={() => setDivision(d)}>D{d}<span className="wide"> {DIVISIONS[d]}</span></button>)}
        </div></div>
      )}
      <div className="boards">
        {shown.map((d) => (
          <section key={d}>
            <h2>{DIVISIONS[d]} <small>D{d}</small></h2>
            <table>
              <thead><tr><th>Driver</th><th>Show up</th><th>Until</th></tr></thead>
              {[...Map.groupBy(data.showUps.filter((s) => s.division === d), (s) => s.section)].map(([section, rows]) => (
                <tbody key={section}>{rows.map((s, i) => <Row key={i} row={s} mine={s.name === me} />)}</tbody>
              ))}
            </table>
          </section>
        ))}
      </div>
    </div>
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
