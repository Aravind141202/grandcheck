// The AI listener for Docker. nginx passes /api/understand here.
import { createServer } from 'node:http';
import { handle, service } from './understand.mjs';
import { createBudget, memoryStore } from './budget.mjs';

const budget = createBudget(memoryStore());

createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > 8000) req.destroy(); });
  req.on('end', async () => {
    const out = req.url.split('?')[0] === '/api/understand'
      ? await handle({ method: req.method, body, origin: req.headers.origin || '', host: req.headers.host || '' }, null, budget)
      : { status: 404, body: { error: 'not found' } };
    res.writeHead(out.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(out.body));
  });
}).listen(3000, () => console.log(`AI listener ready (${service() ? `${service().id} key set` : 'key not set'})`));
