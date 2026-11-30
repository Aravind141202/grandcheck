import { handle } from '../../server/understand.mjs';

export default async req => {
  const { status, body } = await handle({
    method: req.method,
    body: req.method === 'POST' ? await req.text() : '',
    origin: req.headers.get('origin') || '',
    host: new URL(req.url).host,
  });
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
};

export const config = {
  path: '/api/understand',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
