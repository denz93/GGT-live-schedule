// Used by the API and by the site, so nothing here may need a server or a browser.
import type { Segment } from './api/types.ts';

export interface Step { kind: 'route' | 'deadhead' | 'passenger' | 'layover' | 'break'; /** `CAR` for a deadhead by car. */ route: string | null; from: number; to: number; /** Without other work in between. */ minutes: number }

const DUTY: Partial<Record<Segment['kind'], Step['kind']>> = { trip: 'route', deadhead: 'deadhead', car: 'deadhead', ride: 'passenger' };

/** A shorter time off the bus is a paid wait in the runbook. With this limit the breaks add up to its unpaid time. */
const BREAK_MIN = 30;

/** The routes and deadheads of a run with the layovers and breaks. Other work, such as reporting, is left out. */
export function steps(segments: Segment[]): Step[] {
  const out: Step[] = [];
  segments.forEach((s, i) => {
    const before = segments[i - 1];
    const minutes = before ? s.leave - before.arrive : 0;
    if (before && minutes > 0) {
      const sameBus = s.block !== null && s.block === before.block;
      const kind = sameBus || minutes < BREAK_MIN ? 'layover' : 'break';
      const last = out.at(-1);
      if (last?.kind === kind) Object.assign(last, { to: s.leave, minutes: last.minutes + minutes });
      else out.push({ kind, route: null, from: before.arrive, to: s.leave, minutes });
    }
    // A trip without length is where the driver takes over a bus that arrives.
    const kind = DUTY[s.kind];
    if (kind && s.arrive > s.leave) out.push({ kind, route: s.kind === 'car' ? 'CAR' : s.route, from: s.leave, to: s.arrive, minutes: s.arrive - s.leave });
  });
  return out;
}
