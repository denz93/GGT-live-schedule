import type { ClientBase } from 'pg';
import { steps } from '../steps.ts';
import { requireSession } from './auth.ts';
import type { Handler } from './http.ts';
import { withDb } from './pool.ts';
import type { Analysis, AnalysisRun, Segment, Signup } from './types.ts';

const DRIVING: Segment['kind'][] = ['trip', 'deadhead'];

export async function readAnalysis(db: ClientBase): Promise<Analysis> {
  const signups = await db.query<Signup & { id: string }>(
    `SELECT p.start_date::text AS start, p.end_date::text AS "end", source_for('runbook', s.day) AS id
     FROM (SELECT DISTINCT effective_date AS day FROM source_file WHERE kind = 'runbook' AND confirmed_at IS NOT NULL) s, signup_on(s.day) p ORDER BY s.day`);
  const runs = await db.query<Pick<AnalysisRun, 'dayType' | 'days' | 'cost'> & { signup: string; segments: Segment[] }>(
    `SELECT r.signup_id AS signup, r.day_type AS "dayType", cardinality(r.weekdays) AS days, r.cost,
       (SELECT coalesce(json_agg(json_build_object('kind', s.kind, 'block', s.block, 'leave', s.leave_min, 'arrive', s.arrive_min) ORDER BY s.seq), '[]')
        FROM run_segment s WHERE s.run_day_id = r.id) AS segments
     FROM run_day r WHERE r.signup_id = ANY ($1) ORDER BY r.day_type, r.run_no`, [signups.rows.map((s) => s.id)]);
  const bySignup = Map.groupBy(runs.rows, (r) => r.signup);
  return {
    signups: signups.rows.map(({ id, ...signup }) => ({
      ...signup,
      runs: (bySignup.get(id) ?? []).map(({ dayType, days, cost, segments }) => ({
        dayType, days, cost,
        breakMin: steps(segments).reduce((sum, s) => sum + (s.kind === 'break' ? s.minutes : 0), 0),
        driveMin: segments.reduce((sum, s) => sum + (DRIVING.includes(s.kind) ? s.arrive - s.leave : 0), 0),
      })),
    })),
  };
}

export const analysis: Handler = async (request) => {
  requireSession(request);
  return withDb(readAnalysis);
};
