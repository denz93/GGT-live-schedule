import { useEffect, useRef, useState } from 'react';
import type { Known, LoadAnswer, LoadedFile, NameMatch, ReviewIssue, Status } from '../../src/api/types.ts';
import type { Board, Extracted, Markup } from '../../src/import/types.ts';
import { link } from './app.tsx';
import { LoadingUpload } from './loading.tsx';
import { ProgressBar, type Task } from './progress-bar.tsx';
import { BoardEditor, MarkupEditor } from './scan-editor.tsx';
import { request, useData, usePreference, type Session } from './session.ts';
import { longDate, mediumDate, moment } from './time.ts';
import { expected, hasPictures, learn, type Speeds, type Work } from './upload-time.ts';

type LoadedSignup = Status['signups'][number];

const KIND = { runbook: 'Runbook', seniority: 'Seniority list', markup: 'Mark-up', board: 'Hold-down list' };
/** More memory than a phone has would be needed. The largest file so far is under 1 MB. */
const MAX_BYTES = 20_000_000;

interface Read { sha256: string; data: Extracted }
type Scan = { sha256: string; data: Markup | Board };
type Step =
  | { at: 'choose' }
  | { at: 'reading' }
  | { at: 'read'; file: File; found: Read }
  /** `pdf` is the address of the scan on this device, null when the coordinator opens a version from the server. */
  | { at: 'scan'; pdf: string | null; scan: Scan }
  /** `file` when the PDF was already here, so that it was not even read. */
  | { at: 'known'; file: NonNullable<Known['file']> }
  | { at: 'done'; answer: LoadAnswer };

const isScan = (read: Read): read is Scan => read.data.kind === 'markup' || read.data.kind === 'board';

/** What was read, in a few words, so that a wrong file or date is noticed before it is sent. */
function summary(data: Extracted): { day: string; text: string } {
  switch (data.kind) {
    case 'runbook': return { day: data.effectiveDate, text: `${data.runDays.length} runs by day type, ${data.holidays.length} holidays` };
    case 'seniority': return { day: data.effectiveDate, text: `${data.entries.length} drivers` };
    case 'markup': return { day: data.serviceDate, text: `${data.showUps.length} drivers, ${data.openRuns.length} open runs` };
    case 'board': return { day: data.listDate, text: `${data.entries.length} lines` };
  }
}

/** The bytes of a PDF and their fingerprint, by which the server knows the same file again. */
async function fingerprint(file: File): Promise<{ pdf: Uint8Array<ArrayBuffer>; sha256: string }> {
  const pdf = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder('latin1').decode(pdf.subarray(0, 1024)).includes('%PDF-')) throw new Error('This is not a PDF file.');
  return { pdf, sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', pdf))].map((b) => b.toString(16).padStart(2, '0')).join('') };
}

/** Keeps the screen on, because a phone that goes to sleep stops reading. Not every browser can. */
async function stayAwake(): Promise<() => void> {
  try {
    const lock = await navigator.wakeLock.request('screen');
    return () => void lock.release().catch(() => {});
  } catch {
    return () => {};
  }
}

/** For every driver. Only the coordinator can change what was read, and decide about files that others sent. */
export function Upload({ session, onActive }: { session: Session; onActive: (active: boolean) => void }) {
  const coordinator = session.role === 'coordinator';
  const status = useData<Status>('status', session.token);
  const [step, setStep] = useState<Step>({ at: 'choose' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [speeds, setSpeeds] = usePreference<Speeds>(session, 'reading-speeds', {});
  const here = useRef(true);

  useEffect(() => {
    onActive(step.at !== 'choose');
    // Closing the page would stop the reading, or lose what was read.
    if (step.at === 'choose' || step.at === 'known' || step.at === 'done') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [step.at]);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; onActive(false); };
  }, []);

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

  /** Does something long with a progress bar, and remembers how long it took for the next time. */
  async function timed<T>(file: File, work: Work, label: string, run: () => Promise<T>): Promise<T> {
    const started = { label, startedAt: Date.now(), whole: expected(work, file.size, speeds), done: false };
    setTask(started);
    try {
      const answer = await run();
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
    if (file.size > MAX_BYTES) throw new Error('This file is too big. The limit is 20 MB.');
    const { pdf, sha256 } = await fingerprint(file);
    setStep({ at: 'reading' });
    // Without an answer the file is read, and the server looks again when it is sent.
    const { file: same } = await request<Known>(`known?sha256=${sha256}`, session.token).catch(() => ({ file: null }));
    if (same) return setStep({ at: 'known', file: same });
    const sleep = await stayAwake();
    try {
      const work = hasPictures(pdf.buffer) ? 'scan' : 'text';
      const data = await timed(file, work, `Reading ${file.name}`, async () => {
        const reader = await import('./read-file.ts').catch(() => { throw new Error('The reader could not be loaded. Check your signal, reload the page and try again.'); });
        return reader.readFile(pdf);
      });
      const found: Read = { sha256, data };
      // Logged out in the meantime.
      if (!here.current) return;
      if (coordinator && isScan(found)) {
        const { issues } = found.data.issues.some((i) => i.severity === 'error') ? { issues: [] } : await request<{ issues: ReviewIssue[] }>('upload?check=1', session.token, found);
        setStep({ at: 'scan', pdf: URL.createObjectURL(file), scan: { ...found, data: { ...found.data, issues: [...found.data.issues, ...issues] } } });
      } else setStep({ at: 'read', file, found });
    } finally {
      sleep();
    }
  }, { at: 'choose' });

  const send = (found: Read) => request<LoadAnswer>('upload', session.token, found);
  const finish = (answer: LoadAnswer) => { setStep({ at: 'done', answer }); status.reload(); };
  const open = (file: LoadedFile) => attempt(async () => setStep({ at: 'scan', pdf: null, scan: await request<Scan>(`file?id=${file.id}`, session.token) }));
  const decide = (file: LoadedFile, action: 'approve' | 'remove') => attempt(async () => { await request('file', session.token, { id: file.id, action }); status.reload(); });

  if (status.error && !status.data) return <p className="notice error" role="alert">{status.error} <button type="button" className="quiet" onClick={status.reload}>Try again</button></p>;
  if (!status.data) return <LoadingUpload />;
  if (!status.data.ready) {
    if (!coordinator) return <p className="notice">Uploading is not ready yet. The coordinator has to open this page once and press “Set up”.</p>;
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
      {error && step.at !== 'scan' && <p className="error" role="alert">{error}</p>}
      {(step.at === 'choose' || step.at === 'reading') && (
        <>
          <h1>Upload a file</h1>
          <p>Mark-up, hold-down list, runbook or seniority list, as a PDF. Scans should be upright, at 300 dpi. The file is read on this device and stays on it.{!coordinator && ' It does not matter if somebody else has uploaded the same file.'}</p>
          {step.at === 'reading' ? (
            <>
              {task ? <ProgressBar task={task} /> : <p role="status">Looking whether this file is already here…</p>}
              <p className="keep" role="alert"><strong>Do not close this page or lock your phone</strong> until the file has been read. You can look at the other tabs here meanwhile.</p>
            </>
          ) : <label className="main file">
            Choose a PDF
            <input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void read(file); }} />
          </label>}
          {status.data.waiting.length > 0 && <Waiting files={status.data.waiting} busy={busy} onOpen={open} onDecide={decide} />}
          <Loaded files={status.data.files} {...(coordinator ? { tools: { busy, onOpen: open, onDecide: decide } } : {})} />
          {coordinator && <Signups session={session} signups={status.data.signups} onChange={status.reload} />}
          {coordinator && <Names session={session} />}
        </>
      )}
      {step.at === 'read' && <Found read={step.found} coordinator={coordinator} task={task} busy={busy}
        onSend={() => attempt(async () => finish(await timed(step.file, 'store', `Sending ${step.file.name}`, () => send(step.found))))} onCancel={() => { setError(null); setStep({ at: 'choose' }); }} />}
      {step.at === 'scan' && (
        <Review
          scan={step.scan} pdf={step.pdf} busy={busy} error={error} onCancel={() => { setError(null); setStep({ at: 'choose' }); }}
          onConfirm={(data) => attempt(async () => finish(await send({ sha256: step.scan.sha256, data })))}
        />
      )}
      {step.at === 'known' && (
        <>
          <AlreadyHere {...step.file} />
          {coordinator && !step.file.checked && <p>A driver sent it. Go back to check it.</p>}
          {coordinator && step.file.checked && canCorrect(step.file) && <p>To change something in it, go back and choose “Correct”.</p>}
          <p className="actions"><button type="button" className="main" onClick={() => setStep({ at: 'choose' })}>Back</button></p>
        </>
      )}
      {step.at === 'done' && (
        <>
          <Done answer={step.answer} coordinator={coordinator} />
          {coordinator && <Names session={session} />}
          <p className="actions">
            {step.answer.kind === 'markup' && <a className="main" href={link('runs', step.answer.day)}>See the day</a>}
            <button type="button" className="quiet" onClick={() => setStep({ at: 'choose' })}>Upload another file</button>
          </p>
        </>
      )}
    </section>
  );
}

function Found({ read, coordinator, task, busy, onSend, onCancel }: { read: Read; coordinator: boolean; task: Task | null; busy: boolean; onSend: () => void; onCancel: () => void }) {
  const { kind, issues } = read.data;
  const { day, text } = summary(read.data);
  const scan = isScan(read);
  return (
    <>
      <h1>{KIND[kind]} {kind === 'markup' ? 'for' : 'from'} {longDate(day)}</h1>
      <p>{text}.</p>
      <Issues issues={issues} />
      {issues.some((i) => i.severity === 'error') ? (
        <p className="error">{scan ? 'Some lines could not be read, so nothing was sent. Scan the paper again, upright and at 300 dpi, or give the file to the coordinator, who can correct it.' : 'This file has problems that must be fixed in the file or the reader first. Nothing was sent.'}</p>
      ) : task ? <ProgressBar task={task} /> : (
        <>
          <p>{scan ? 'Compare the date and the numbers with the paper. Every driver sees it as soon as you send it, and the coordinator can correct it later.' : 'Every driver sees it as soon as you send it.'}</p>
          <button type="button" className="main" disabled={busy} onClick={onSend}>{coordinator ? 'Show it to drivers' : 'Send it to all drivers'}</button>
        </>
      )}
      <button type="button" className="quiet" disabled={busy} onClick={onCancel}>Cancel</button>
    </>
  );
}

function AlreadyHere({ kind, day, at, checked }: { kind: LoadedFile['kind']; day: string; at?: string; checked?: boolean }) {
  return (
    <>
      <h1>This file already exists</h1>
      <p>{KIND[kind]} {kind === 'markup' ? 'for' : 'from'} {longDate(day)} is saved{at && <>, {checked ? 'checked' : 'uploaded'} {moment(at)}</>}. Nothing was changed.</p>
    </>
  );
}

function Done({ answer: { kind, day, result, issues }, coordinator }: { answer: LoadAnswer; coordinator: boolean }) {
  const name = `${KIND[kind]} ${kind === 'markup' ? 'for' : 'from'} ${longDate(day)}`;
  if (result === 'known') return <AlreadyHere kind={kind} day={day} />;
  if (result === 'waiting') return <><h1>Sent to the coordinator</h1><p>{name} is different from the one that the coordinator has checked. Drivers go on seeing the checked one until the coordinator has looked at yours.</p></>;
  return <><h1>{name} is live</h1>{!coordinator && <p>Thank you. All drivers can see it now.</p>}<Issues issues={issues} /></>;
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

function Review({ scan, pdf, busy, error, onConfirm, onCancel }: { scan: Scan; pdf: string | null; busy: boolean; error: string | null; onConfirm: (data: Markup | Board) => void; onCancel: () => void }) {
  const [data, setData] = useState(scan.data);
  return (
    <>
      <h1>{KIND[data.kind]}: compare with the paper</h1>
      <p>{pdf ? 'Drivers see nothing until you confirm.' : 'Compare it with your copy of the paper. Drivers see your corrections when you confirm.'} Times are written as on the paper: 437a, 1202p, and 1253x after midnight.</p>
      <Issues issues={scan.data.issues} />
      <div className={pdf ? 'review' : undefined}>
        {pdf && <div className="paper">
          <a href={pdf} target="_blank" rel="noreferrer">Open the scan in a new tab</a>
          <iframe src={pdf} title="The uploaded scan" />
        </div>}
        <div className="editor">
          {data.kind === 'markup' ? <MarkupEditor data={data} onChange={setData} /> : <BoardEditor data={data} onChange={setData} />}
          {error && <p className="error" role="alert">{error}</p>}
          <p className="actions">
            <button type="button" className="main" disabled={busy} aria-busy={busy} onClick={() => onConfirm({ ...data, issues: [] })}>{busy ? 'Saving…' : 'It matches, show it to drivers'}</button>
            <button type="button" className="quiet" disabled={busy} onClick={onCancel}>{pdf ? 'Discard' : 'Cancel'}</button>
          </p>
        </div>
      </div>
    </>
  );
}

interface Tools { busy: boolean; onOpen: (file: LoadedFile) => void; onDecide: (file: LoadedFile, action: 'approve' | 'remove') => void }

const canCorrect = (file: Pick<LoadedFile, 'kind'>) => file.kind === 'markup' || file.kind === 'board';
const points = (n: number) => (n ? `, ${n} ${n === 1 ? 'point' : 'points'} to check` : '');

/** Versions of drivers that differ from one the coordinator has checked. */
function Waiting({ files, busy, onOpen, onDecide }: { files: LoadedFile[] } & Tools) {
  return (
    <div className="waiting-files">
      <h2>Other versions from drivers</h2>
      <p>You had already checked these files, so drivers do not see these versions. Use one if the paper has changed.</p>
      <ul>
        {files.map((f) => (
          <li key={f.id}>
            <span><strong>{KIND[f.kind]}, {longDate(f.day)}</strong><br />{f.by ?? 'A driver'}, {moment(f.at)}{points(f.points)}</span>
            <span className="actions">
              {canCorrect(f) && <button type="button" className="quiet" disabled={busy} onClick={() => onOpen(f)}>Look at it</button>}
              <button type="button" className="quiet" disabled={busy} onClick={() => onDecide(f, 'approve')}>Use it</button>
              <button type="button" className="quiet" disabled={busy} onClick={() => onDecide(f, 'remove')}>Ignore</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Loaded({ files, tools }: { files: LoadedFile[]; tools?: Tools }) {
  const [removing, setRemoving] = useState<string | null>(null);
  if (!files.length) return <p className="notice">Nothing has been uploaded yet. Start with the runbook, then the seniority list, so that drivers can log in.</p>;
  return (
    <div className="loaded">
      <h2>What drivers see now</h2>
      <ul>
        {files.slice(0, 30).map((f) => (
          <li key={f.id}>
            <span>
              <strong>{KIND[f.kind]}, {f.kind === 'markup' ? '' : 'from '}{longDate(f.day)}</strong><br />
              {f.signup ? `Shake-up of ${mediumDate(f.signup)}` : 'In no shake-up, so not shown'}. {f.checked ? `Checked ${moment(f.at)}` : `Sent by ${f.by ?? 'a driver'}, ${moment(f.at)}`}
              {!f.checked && <em className="tag"> Not checked{points(f.points)}</em>}
            </span>
            {tools && <span className="actions">
              {removing === f.id ? (
                <>
                  Drivers will see the version before it, if there is one.
                  <button type="button" className="quiet" disabled={tools.busy} onClick={() => { setRemoving(null); tools.onDecide(f, 'remove'); }}>Remove it</button>
                  <button type="button" className="quiet" onClick={() => setRemoving(null)}>Keep it</button>
                </>
              ) : (
                <>
                  {canCorrect(f) && <button type="button" className="quiet" disabled={tools.busy} onClick={() => tools.onOpen(f)}>{f.checked ? 'Correct' : 'Check and correct'}</button>}
                  {!canCorrect(f) && !f.checked && <button type="button" className="quiet" disabled={tools.busy} onClick={() => tools.onDecide(f, 'approve')}>It is right</button>}
                  <button type="button" className="quiet" disabled={tools.busy} onClick={() => setRemoving(f.id)}>Remove</button>
                </>
              )}
            </span>}
          </li>
        ))}
      </ul>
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
