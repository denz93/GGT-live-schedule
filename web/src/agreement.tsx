import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePreference, type Session } from './session.ts';

const POINTS = [
  'This website uses information that the District posts for its drivers, and shows it in a different way so that it is easier to understand. It does not alter or manipulate that information in any way.',
  'The information is read from PDF files by software, and that can lead to errors. Use this website at your own risk.',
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
          <p>You did not agree to the agreement. This website is only for drivers who agree to every point.</p>
          <p>If you change your mind, you can open the agreement again.</p>
          <button type="button" className="main" onClick={() => { setPoint(0); setDecision(null); }}>Open the agreement again</button>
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
      <Title>Before you start</Title>
      <p className="sub">Point {number + 1} of {POINTS.length}. Please read it and agree to go on.</p>
      {/* The rest is there from the start but cannot be seen, so that no line jumps and a screen reader gets all of it. */}
      <p className="point">{text.slice(0, typed)}<span>{text.slice(typed)}</span></p>
      <button type="button" className="main" disabled={!done} onClick={onAgree}>I agree</button>
      <button type="button" className="quiet" onClick={onRefuse}>I do not agree</button>
    </section>
  );
}
