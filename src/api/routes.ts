import { confirmName, confirmScan, listNames, setSignupEnd, setup, status } from './admin.ts';
import type { Handler } from './http.ts';
import { plan } from './plan.ts';
import { day, run } from './schedule.ts';

/** Everything except the two logins and the PDF reader, which are functions of their own. */
export const mainRoutes: Record<string, Handler> = {
  'GET /api/day': day,
  'GET /api/run': run,
  'GET /api/plan': plan,
  'GET /api/status': status,
  'POST /api/setup': setup,
  'POST /api/signup-end': setSignupEnd,
  'POST /api/scan': confirmScan,
  'GET /api/names': listNames,
  'POST /api/names': confirmName,
};
