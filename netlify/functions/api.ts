import type { Config } from '@netlify/functions';
import { serve } from '../../src/api/http.ts';
import { mainRoutes } from '../../src/api/routes.ts';

export default (request: Request) => serve(request, mainRoutes);

export const config: Config = {
  path: ['/api/day', '/api/run', '/api/schedule', '/api/plan', '/api/analysis', '/api/status', '/api/setup', '/api/signup-end', '/api/known', '/api/upload', '/api/file', '/api/names'],
};
