import type { Config } from '@netlify/functions';
import { serve } from '../../src/api/http.ts';
import { driverLogin } from '../../src/api/login.ts';

export default (request: Request) => serve(request, { 'POST /api/login': driverLogin });

export const config: Config = {
  path: '/api/login',
  rateLimit: { windowLimit: 20, windowSize: 180, aggregateBy: ['ip', 'domain'] },
};
