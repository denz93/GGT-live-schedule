import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePreference, type Session } from './session.ts';

const POINTS = [
  'This website presents information that the District makes available to its drivers, in a different format that is intended to be easier to understand. It does not alter or manipulate that information in any way.',
  'The information is extracted from PDF files by software, and this process may introduce errors. You use this website at your own risk.',
  'This website is intended solely for Golden Gate Transit drivers in the Bus Division. You may not share it, or any information on it, with anyone outside that group.',
  'Possible run assignments shown on this website are estimates made by the website itself. The dispatcher makes all final assignments.',
];
/** Raise this when the meaning of a point changes, so that every driver is asked again. */
const VERSION = 1;
const MS_PER_LETTER = 35;

interface Decision { version: number; agreed: boolean; at: string }

/** Shows the site only to a driver who agreed to every point. The coordinator is not asked. */
export function Agreement({ session, onLogout, children }: { session: Session; onLogout: () => void; children: ReactNode }) {
  const [decision, setDecision] = usePreference<Decision | null>(session, 'agreement', null);
  const [point, setPoint] = useState(0);
  const current = decision?.version === VERSION ? decision : null;
  const decide = (agreed: boolean) => setDecision({ version: VERSION, agreed, at: new Date().toISOString() });

  if (session.role !== 'driver' || current?.agreed) return children;

  return (
    <main className="login">
      {current ? (
        <section>
          <Title>You cannot use this website</Title>
          <p>You did not accept the user agreement. Access is limited to drivers who agree to every point.</p>
          <p>If you change your mind, you may review the agreement again.</p>
          <button type="button" className="main" onClick={() => { setPoint(0); setDecision(null); }}>Review the agreement again</button>
          <button type="button" className="quiet" onClick={onLogout}>Log out</button>
        </section>
      ) : (
        <Point key={point} number={point} onAgree={() => (point + 1 < POINTS.length ? setPoint(point + 1) : decide(true))} onRefuse={() => decide(false)} />
      )}
    </main>
  );
}

/** Takes the focus, so that a screen reader begins here when the screen changes. */
function Title({ children }: { children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return <h1 ref={title} tabIndex={-1}>{children}</h1>;
}

/** One point, typed out letter by letter. It can be agreed to only when all of it is there. */
function Point({ number, onAgree, onRefuse }: { number: number; onAgree: () => void; onRefuse: () => void }) {
  const text = POINTS[number]!;
  const [typed, setTyped] = useState(() => (matchMedia('(prefers-reduced-motion: reduce)').matches ? text.length : 0));
  const done = typed >= text.length;

  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => setTyped((n) => n + 1), MS_PER_LETTER);
    return () => clearInterval(timer);
  }, [done]);

  return (
    <section>
      <Title>User agreement</Title>
      <div className="agreement-progress" role="progressbar" aria-label="Progress" aria-valuemin={1} aria-valuemax={POINTS.length} aria-valuenow={number + 1} aria-valuetext={`Point ${number + 1} of ${POINTS.length}`}>
        {POINTS.map((_, i) => <i key={i} className={i <= number ? 'full' : undefined} />)}
      </div>
      <p className="sub">Please read and agree to continue.</p>
      {/* The rest is there from the start but cannot be seen, so that no line jumps and a screen reader gets all of it. */}
      <p className="agreement-text">{text.slice(0, typed)}<span>{text.slice(typed)}</span></p>
      <button type="button" className="main" disabled={!done} onClick={onAgree}>I agree</button>
      <button type="button" className="quiet" onClick={onRefuse}>I do not agree</button>
    </section>
  );
}
