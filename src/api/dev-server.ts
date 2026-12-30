import { createServer } from 'node:http';
import { serve } from './http.ts';
import { coordinatorLogin, driverLogin } from './login.ts';
import { mainRoutes } from './routes.ts';
import { upload } from './upload.ts';

// The whole API in one process, for work on a computer. On Netlify each file in netlify/functions is a function.
const routes = { ...mainRoutes, 'POST /api/login': driverLogin, 'POST /api/coordinator/login': coordinatorLogin, 'POST /api/upload': upload };
const port = Number(process.env.PORT ?? 8787);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method!, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
  });
  const answer = await serve(request, routes);
  res.writeHead(answer.status, Object.fromEntries(answer.headers));
  res.end(Buffer.from(await answer.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`API on http://localhost:${port}`));
