import { useEffect, useState } from 'react';
import type { LoadAnswer } from '../../src/api/admin.ts';
import type { LoadedFile, NameMatch, ReviewIssue, Signup } from '../../src/api/types.ts';
import type { Board, Markup } from '../../src/import/types.ts';
import { link } from './app.tsx';
import { LoadingUpload } from './loading.tsx';
import { ProgressBar, type Task } from './progress-bar.tsx';
import { BoardEditor, MarkupEditor } from './scan-editor.tsx';
import { request, useData, usePreference, type Session } from './session.ts';
import { longDate, mediumDate, moment } from './time.ts';
import { expected, hasPictures, learn, type Speeds, type Work } from './upload-time.ts';

type LoadedSignup = Signup & { entered: boolean };

const KIND = { runbook: 'Runbook', seniority: 'Seniority list', markup: 'Mark-up', board: 'Hold-down list' };

type TextFile = { summary: { kind: 'runbook' | 'seniority'; day: string; text: string }; issues: ReviewIssue[] };
type Scan = { sha256: string; data: Markup | Board };
type Step =
  | { at: 'choose' }
  | { at: 'reading' }
  | { at: 'text'; file: File; found: TextFile }
  | { at: 'scan'; pdf: string; scan: Scan }
  | { at: 'done'; answer: LoadAnswer };

export function Upload({ session }: { session: Session }) {
  const status = useData<{ ready: boolean; files: LoadedFile[]; signups: LoadedSignup[] }>('status', session.token);
  const [step, setStep] = useState<Step>({ at: 'choose' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [speeds, setSpeeds] = usePreference<Speeds>(session, 'upload-speeds', {});

  // Unsaved corrections would be lost.
  useEffect(() => {
    if (step.at !== 'scan') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [step.at]);

  async function attempt(work: () => Promise<void>, otherwise?: Step) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
      if (otherwise) setStep(otherwise);
    } finally {
      setBusy(false);
    }
  }

  /** Sends a file with a progress bar, and remembers how long it took for the next one. */
  async function send<T>(path: string, file: File, work: Work, label: string): Promise<T> {
    const started = { label, startedAt: Date.now(), whole: expected(work, file.size, speeds), done: false };
    setTask(started);
    try {
      const answer = await request<T>(path, session.token, file);
      setSpeeds(learn(work, file.size, Date.now() - started.startedAt, speeds));
      setTask({ ...started, done: true });
      // Long enough to see the bar fill up.
      await new Promise((resolve) => setTimeout(resolve, 350));
      return answer;
    } finally {
      setTask(null);
    }
  }

  const read = (file: File) => attempt(async () => {
    setStep({ at: 'reading' });
    const found = await send<TextFile | Scan>('upload', file, hasPictures(await file.arrayBuffer()) ? 'scan' : 'text', `Reading ${file.name}`);
    setStep('data' in found ? { at: 'scan', pdf: URL.createObjectURL(file), scan: found } : { at: 'text', file, found });
  }, { at: 'choose' });

  const finish = (answer: LoadAnswer) => { setStep({ at: 'done', answer }); status.reload(); scrollTo(0, 0); };

  if (status.error && !status.data) return <p className="notice error" role="alert">{status.error} <button type="button" className="quiet" onClick={status.reload}>Try again</button></p>;
  if (!status.data) return <LoadingUpload />;
  if (!status.data.ready) {
    return (
      <section className="upload">
        <h1>Set up the database</h1>
        <p>The database is connected but does not have the newest tables. This adds them and removes nothing.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="main" disabled={busy} aria-busy={busy} onClick={() => attempt(async () => { await request('setup', session.token, {}); status.reload(); })}>{busy ? 'Setting up…' : 'Set up'}</button>
      </section>
    );
  }

  return (
    <section className={`upload ${step.at}`}>
      {error && <p className="error" role="alert">{error}</p>}
      {(step.at === 'choose' || step.at === 'reading') && (
        <>
          <h1>Upload a file</h1>
          <p>Mark-up, hold-down list, runbook or seniority list, as a PDF. Scans should be upright, at 300 dpi. You check what was read before drivers see it, and the PDF itself is not kept.</p>
          {step.at === 'reading' ? task && <ProgressBar task={task} /> : <label className="main file">
            Choose a PDF
            <input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void read(file); }} />
          </label>}
          <Loaded files={status.data.files} />
          <Signups session={session} signups={status.data.signups} onChange={status.reload} />
          <Names session={session} />
        </>
      )}
      {step.at === 'text' && (
        <>
          <h1>{KIND[step.found.summary.kind]}, effective {longDate(step.found.summary.day)}</h1>
          <p>{step.found.summary.text}.</p>
          <Issues issues={step.found.issues} />
          {step.found.issues.some((i) => i.severity === 'error') ? <p className="error">This file has problems that must be fixed in the file or the reader first. Nothing was stored.</p> : task ? <ProgressBar task={task} /> : (
            <button type="button" className="main" disabled={busy} onClick={() => attempt(async () => finish(await send<LoadAnswer>('upload?confirm=1', step.file, 'store', `Saving ${step.file.name}`)))}>Show it to drivers</button>
          )}
          <button type="button" className="quiet" disabled={busy} onClick={() => setStep({ at: 'choose' })}>Cancel</button>
        </>
      )}
      {step.at === 'scan' && (
        <Review
          scan={step.scan} pdf={step.pdf} busy={busy} error={error} onCancel={() => setStep({ at: 'choose' })}
          onConfirm={(data) => attempt(async () => finish(await request<LoadAnswer>('scan', session.token, { sha256: step.scan.sha256, data })))}
        />
      )}
      {step.at === 'done' && (
        <>
          <h1>{KIND[step.answer.kind]} for {longDate(step.answer.day)} is live</h1>
          {!step.answer.created && <p>It was already stored, so nothing changed.</p>}
          <Issues issues={step.answer.issues} />
          <Names session={session} />
          <p className="actions">
            {step.answer.kind === 'markup' && <a className="main" href={link('runs', step.answer.day)}>See the day</a>}
            <button type="button" className="quiet" onClick={() => setStep({ at: 'choose' })}>Upload another file</button>
          </p>
        </>
      )}
    </section>
  );
}

function Issues({ issues }: { issues: ReviewIssue[] }) {
  if (!issues.length) return null;
  return (
    <div className="issues">
      <h2>Please check</h2>
      <ul>{issues.map((i, n) => <li key={n} className={i.severity === 'error' ? 'error' : undefined}><b>{i.where}:</b> {i.message}</li>)}</ul>
    </div>
  );
}

function Review({ scan, pdf, busy, error, onConfirm, onCancel }: { scan: Scan; pdf: string; busy: boolean; error: string | null; onConfirm: (data: Markup | Board) => void; onCancel: () => void }) {
  const [data, setData] = useState(scan.data);
  return (
    <>
      <h1>{KIND[data.kind]}: compare with the paper</h1>
      <p>Drivers see nothing until you confirm. Times are written as on the paper: 437a, 1202p, and 1253x after midnight.</p>
      <Issues issues={scan.data.issues} />
      <div className="review">
        <div className="paper">
          <a href={pdf} target="_blank" rel="noreferrer">Open the scan in a new tab</a>
          <iframe src={pdf} title="The uploaded scan" />
        </div>
        <div className="editor">
          {data.kind === 'markup' ? <MarkupEditor data={data} onChange={setData} /> : <BoardEditor data={data} onChange={setData} />}
          {error && <p className="error" role="alert">{error}</p>}
          <p className="actions">
            <button type="button" className="main" disabled={busy} aria-busy={busy} onClick={() => onConfirm({ ...data, issues: [] })}>{busy ? 'Saving…' : 'It matches, show it to drivers'}</button>
            <button type="button" className="quiet" disabled={busy} onClick={onCancel}>Discard</button>
          </p>
        </div>
      </div>
    </>
  );
}

function Loaded({ files }: { files: LoadedFile[] }) {
  if (!files.length) return <p className="notice">Nothing has been uploaded yet. Start with the runbook, then the seniority list, so that drivers can log in.</p>;
  return (
    <div className="loaded">
      <h2>What drivers see now</h2>
      <table>
        <thead><tr><th>File</th><th>For</th><th>Shake-up</th><th>Confirmed</th></tr></thead>
        <tbody>{files.slice(0, 30).map((f) => <tr key={f.kind + f.day}><td>{KIND[f.kind]}</td><td>{f.kind === 'markup' ? '' : 'from '}{longDate(f.day)}</td><td>{f.signup ? mediumDate(f.signup) : 'None, not shown'}</td><td>{moment(f.confirmedAt)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Signups({ session, signups, onChange }: { session: Session; signups: LoadedSignup[]; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null);
  if (!signups.length) return null;
  const save = async (start: string, end: string | null) => {
    setError(null);
    try {
      await request('signup-end', session.token, { start, end });
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="signups">
      <h2>Shake-ups</h2>
      <p>A shake-up lasts until the day before the next one starts. Enter a last day only if you know it earlier.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <table>
        <thead><tr><th>Starts</th><th>Last day</th></tr></thead>
        <tbody>
          {signups.map((s) => (
            <tr key={s.start}>
              <td>{longDate(s.start)}</td>
              <td>{s.end && !s.entered ? `${longDate(s.end)}, before the next one` : (
                <EndDate key={s.end} signup={s} onSave={(end) => save(s.start, end)} />
              )}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EndDate({ signup, onSave }: { signup: LoadedSignup; onSave: (end: string | null) => void }) {
  const [end, setEnd] = useState(signup.end ?? '');
  return (
    <>
      <input type="date" aria-label={`Last day of the shake-up of ${longDate(signup.start)}`} min={signup.start} value={end} onChange={(e) => setEnd(e.target.value)} />
      {end !== (signup.end ?? '') && <button type="button" className="quiet" onClick={() => onSave(end || null)}>Save</button>}
      {!signup.end && !end && ' Not known yet'}
    </>
  );
}

interface NamesAnswer { waiting: NameMatch[]; drivers: { id: string; name: string }[] }

function Names({ session }: { session: Session }) {
  const { data, reload } = useData<NamesAnswer>('names', session.token);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  if (!data?.waiting.length) return null;
  const save = async (name: NameMatch, driverId: string) => {
    setError(null);
    try {
      await request('names', session.token, { key: name.key, printed: name.printed, driverId });
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="names">
      <h2>Who is this?</h2>
      <p>These names are written differently from the seniority list. Until you match them, those drivers do not see their own days.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <ul>
        {data.waiting.map((n) => {
          const driver = chosen[n.key] ?? n.suggestedId ?? '';
          return (
            <li key={n.key}>
              <span>{n.printed}</span>
              <select aria-label={`Driver for ${n.printed}`} value={driver} onChange={(e) => setChosen({ ...chosen, [n.key]: e.target.value })}>
                <option value="">Not on the list</option>
                {data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <button type="button" className="quiet" disabled={!driver} onClick={() => save(n, driver)}>Match</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
