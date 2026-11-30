// The AI listener and its guardrails, with a stand-in model: no key and no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hideNumbers, validStory, validCheck } from '../app/js/aifields.js';
import { handle } from '../server/understand.mjs';
import { newCase, applyStory, applySms } from '../app/js/rules.js';

const model = (answer, seen = []) => ({ messages: { create: async request => { seen.push(request); return { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(answer) }] }; } } });
const post = (body, client, extra = {}) => handle({ method: 'POST', body: JSON.stringify(body), ...extra }, client);

test('OTPs, long numbers and payment IDs are hidden before anything is sent', () => {
  const out = hideNumbers('my OTP is 482913, he is on 98765 43210, ref 432188901128, pay demo.fraud@upi 48500 rupees');
  assert.ok(!/482913|98765|432188901128|demo\.fraud/.test(out), out);
  assert.match(out, /48500/);
});

test('without a key the listener says so', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  assert.deepEqual((await handle({ method: 'GET' })).body, { ready: false, model: null });
  assert.deepEqual(await post({ task: 'story', text: 'hello' }), { status: 503, body: { error: 'key not set' } });
});

test('a story comes back as checked fields only, and numbers never reach the model', async () => {
  const seen = [];
  const res = await post({ task: 'story', text: 'I sent forty thousand, call 9876543210' }, model({ amount_rupees: 40000, scam_type: 'digital_arrest', same_payment_answer: 'none', advice: 'ignored' }, seen));
  assert.deepEqual(res.body.result, { amount: 40000, scam: 'digital_arrest', answer: null, reply: null });
  assert.ok(!JSON.stringify(seen[0].messages).includes('9876543210'));
  assert.equal(seen[0].model, 'claude-haiku-5-5');
});

test('an amount she never said, or an unknown value, is not believed', () => {
  assert.equal(validStory({ amount_rupees: 50000 }, 'a police man called me').amount, null);
  assert.equal(validStory({ amount_rupees: -5 }, 'sent 5').amount, null);
  assert.equal(validStory({ scam_type: 'aliens', same_payment_answer: 'maybe' }, 'x').scam, null);
  assert.equal(validCheck({ is_scam: 'yes' }).scam, false);
  assert.equal(validCheck({ is_scam: true, reason: 'because' }).reason, 'other');
});

test('bad requests, other websites and model failures are refused', async () => {
  const ok = model({ is_scam: false, reason: 'none' });
  assert.equal((await post({ task: 'toString', text: 'x' }, ok)).status, 400);
  assert.equal((await post({ task: 'check', text: 'x'.repeat(700) }, ok)).status, 400);
  assert.equal((await handle({ method: 'POST', body: 'not json' }, ok)).status, 400);
  assert.equal((await post({ task: 'check', text: 'hi' }, ok, { origin: 'https://other.example', host: 'grandcheck.netlify.app' })).status, 403);
  const refused = { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } };
  assert.equal((await post({ task: 'check', text: 'hi' }, refused)).status, 502);
  const broken = { messages: { create: async () => { throw Object.assign(new Error('x'), { status: 500 }); } } };
  assert.equal((await post({ task: 'check', text: 'hi' }, broken)).status, 502);
});

test('the AI fills only what the rules did not find', () => {
  const c = newCase();
  applyStory(c, 'they frightened me and I gave the money, forty grand', Date.now(), { amount: 40000, scam: 'digital_arrest' });
  assert.equal(c.amount, 40000);
  assert.equal(c.scam.id, 'digital_arrest');
  assert.ok(c.trace.some(t => /AI listening/.test(t.rule)));
});

test('when rules and AI hear different amounts, the rules figure is kept and she is asked', () => {
  const c = newCase();
  applyStory(c, 'I sent 48000 rupees', Date.now(), { amount: 4800 });
  assert.equal(c.amount, 48000);
  assert.equal(c.doubt, 4800);
});

test('the bank SMS still wins over an amount the AI heard', () => {
  const c = newCase();
  applySms(c, 'Sent Rs.48500.00 From HDFC Bank A/C *4521 To demo.fraud@upi On 30/11/26 at 10:00 Ref 432188901128');
  applyStory(c, 'forty grand went', Date.now(), { amount: 40000 });
  assert.equal(c.amount, 48500);
  assert.equal(c.mismatch.spoken, 40000);
});

// The real SDK, with the network replaced: what would actually be sent to DeepSeek, and what is believed back.
async function withDeepSeek(reply, run) {
  const real = globalThis.fetch, sent = [], saved = { ...process.env };
  process.env.DEEPSEEK_API_KEY = 'test-deepseek-key';
  process.env.ANTHROPIC_API_KEY = 'test-other-key';
  process.env.ANTHROPIC_AUTH_TOKEN = 'test-other-token';
  process.env.ANTHROPIC_BASE_URL = 'https://elsewhere.example';
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
    return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'deepseek-flash', stop_reason: reply.stop || 'end_turn', content: [{ type: 'text', text: reply.text }], usage: { input_tokens: 1, output_tokens: 1 } });
  };
  try { await run(sent); } finally {
    globalThis.fetch = real;
    for (const k of ['DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
const ask = (task, text) => handle({ method: 'POST', body: JSON.stringify({ task, text }) });

test('a DeepSeek key sends only that key, only to DeepSeek, with numbers hidden', async () => {
  await withDeepSeek({ text: '```json\n{"amount_rupees": 40000, "scam_type": "kyc", "same_payment_answer": "none", "yes_no_answer": "none"}\n```' }, async sent => {
    assert.deepEqual((await handle({ method: 'GET' })).body, { ready: true, model: 'deepseek-flash', service: 'deepseek' });
    const res = await ask('story', 'forty thousand went, he is on 9876543210');
    assert.deepEqual(res.body.result, { amount: 40000, scam: 'kyc', answer: null, reply: null });
    const [{ url, headers, body }] = sent;
    assert.equal(url, 'https://api.deepseek.com/anthropic/v1/messages');
    assert.equal(headers.get('authorization'), 'Bearer test-deepseek-key'); // DeepSeek accepts this header
    assert.ok(!JSON.stringify([...headers]).includes('test-other'));
    assert.deepEqual(body.thinking, { type: 'disabled' });
    assert.equal(body.output_config, undefined);
    assert.match(body.system, /JSON object/);
    assert.match(body.system, /"digital_arrest"/);
    assert.ok(!JSON.stringify(body).includes('9876543210'));
  });
});

test('an unreadable or empty answer is never taken as "no scam"', async () => {
  for (const reply of [{ text: 'I think it is fine.' }, { text: '{}' }, { text: '{"is_scam": "no"}' }, { text: '{"is_scam": false, "reason": "none"}', stop: 'max_tokens' }, { text: '' }]) {
    await withDeepSeek(reply, async () => assert.equal((await ask('check', 'hello there')).status, 502, reply.text));
  }
  await withDeepSeek({ text: '{"is_scam": true, "reason": "pay_first"}' }, async () => assert.deepEqual((await ask('check', 'pay first')).body.result, { scam: true, reason: 'pay_first' }));
});
