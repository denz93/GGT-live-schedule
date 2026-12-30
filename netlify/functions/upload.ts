import type { Config } from '@netlify/functions';
import { serve } from '../../src/api/http.ts';
import { upload } from '../../src/api/upload.ts';

export default (request: Request) => serve(request, { 'POST /api/upload': upload });

export const config: Config = { path: '/api/upload' };
