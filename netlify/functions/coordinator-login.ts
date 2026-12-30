import type { Config } from '@netlify/functions';
import { serve } from '../../src/api/http.ts';
import { coordinatorLogin } from '../../src/api/login.ts';

export default (request: Request) => serve(request, { 'POST /api/coordinator/login': coordinatorLogin });

export const config: Config = {
  path: '/api/coordinator/login',
  rateLimit: { windowLimit: 10, windowSize: 180, aggregateBy: ['ip', 'domain'] },
};
