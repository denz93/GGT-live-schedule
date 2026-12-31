import { analysis } from './analysis.ts';
import { confirmName, decideFile, listNames, openFile, setSignupEnd, setup, status } from './admin.ts';
import type { Handler } from './http.ts';
import { plan } from './plan.ts';
import { day, run, schedule } from './schedule.ts';
import { known, upload } from './upload.ts';

/** Everything except the two logins, which are functions of their own. */
export const mainRoutes: Record<string, Handler> = {
  'GET /api/day': day,
  'GET /api/run': run,
  'GET /api/schedule': schedule,
  'GET /api/plan': plan,
  'GET /api/analysis': analysis,
  'GET /api/status': status,
  'POST /api/setup': setup,
  'POST /api/signup-end': setSignupEnd,
  'GET /api/known': known,
  'POST /api/upload': upload,
  'GET /api/file': openFile,
  'POST /api/file': decideFile,
  'GET /api/names': listNames,
  'POST /api/names': confirmName,
};
