import { useEffect, useState } from 'react';
import { progress } from './upload-time.ts';

export interface Task { label: string; startedAt: number; /** The expected time, in milliseconds. */ whole: number; done: boolean }

/** Fills up while the time left counts down. When a file takes longer than expected, it says so instead of showing 0. */
export function ProgressBar({ task }: { task: Task }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const { full, left } = progress(now - task.startedAt, task.whole);
  const percent = task.done ? 100 : Math.round(full * 1000) / 10;
  const words = task.done ? 'Done' : left ? `About ${left} left` : 'Almost done, a little longer than usual';
  return (
    <div className="progress">
      <p><strong role="status">{task.label}</strong><span>{words}</span></p>
      <div className={`track${left || task.done ? '' : ' late'}`} role="progressbar" aria-label={task.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-valuetext={words}>
        <i style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
