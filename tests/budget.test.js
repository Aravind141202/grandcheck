// The spending cap: no call may start once the money set aside would pass it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudget, memoryStore, blobStore, worstCost, usedCost, CAP_USD } from '../server/budget.mjs';
import { handle } from '../server/understand.mjs';

const model = (calls, usage = { input_tokens: 1000, output_tokens: 100 }) => ({ messages: { create: async () => { calls.push(1); return { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"is_scam": false, "reason": "none"}' }], usage }; } } });
const check = (client, budget) => handle({ method: 'POST', body: JSON.stringify({ task: 'check', text: 'hello' }) }, client, budget);
const status = budget => handle({ method: 'GET' }, model([]), budget);

test('the cap is one dollar, and a call is charged what it used', async () => {
  assert.equal(CAP_USD, 1);
  const budget = createBudget(memoryStore());
  assert.equal((await check(model([]), budget)).status, 200);
  assert.equal(await budget.spent(), usedCost('anthropic', { input_tokens: 1000, output_tokens: 100 }));
  assert.equal(usedCost('deepseek', { input_tokens: 1000, cache_read_input_tokens: 1000, output_tokens: 100 }), 720);
  assert.equal(usedCost('deepseek', undefined), null);
});

test('at the cap no call is made, and the app is told why', async () => {
  const calls = [];
  const budget = createBudget(memoryStore(1e6 - 10));
  assert.deepEqual(await check(model(calls), budget), { status: 429, body: { error: 'spending limit reached' } });
  assert.equal(calls.length, 0);
  assert.deepEqual((await status(budget)).body, { ready: false, model: null, reason: 'limit', spent_usd: 0.99999, cap_usd: 1 });
});

test('calls arriving together can never pass the cap', async () => {
  const budget = createBudget(memoryStore(), 0.01);
  const room = worstCost('deepseek');
  const results = await Promise.all(Array.from({ length: 60 }, () => budget.reserve(room)));
  assert.ok(await budget.spent() <= 10000);
  assert.ok(results.filter(Boolean).length <= Math.floor(10000 / room));
  assert.ok(results.some(Boolean));
});

test('a failed or silent call keeps the full amount set aside', async () => {
  const broken = { messages: { create: async () => { throw new Error('timeout'); } } };
  const budget = createBudget(memoryStore());
  assert.equal((await check(broken, budget)).status, 502);
  assert.equal(await budget.spent(), worstCost('anthropic'));
  const silent = createBudget(memoryStore());
  await check(model([], null), silent);
  assert.equal(await silent.spent(), worstCost('anthropic'));
});

test('if the total cannot be read, nothing is spent', async () => {
  const calls = [];
  const budget = createBudget({ read: async () => { throw new Error('down'); }, write: async () => true });
  assert.deepEqual(await check(model(calls), budget), { status: 503, body: { error: 'spending limit unavailable' } });
  assert.equal(calls.length, 0);
  assert.equal((await status(budget)).body.ready, false);
});

test('the Netlify store saves only over the total it read', async () => {
  let saved = null, tag = 0;
  const fake = {
    getWithMetadata: async () => saved && { data: saved, etag: String(tag) },
    setJSON: async (key, data, { onlyIfNew, onlyIfMatch }) => {
      if (onlyIfNew ? saved : onlyIfMatch !== String(tag)) return { modified: false };
      saved = data; tag += 1; return { modified: true };
    },
  };
  const store = blobStore(() => fake);
  assert.deepEqual(await store.read(), { value: 0, version: null });
  assert.equal(await store.write(5, null), true);
  assert.equal(await store.write(9, null), false);
  assert.equal(await store.write(7, 'old'), false);
  assert.deepEqual(await store.read(), { value: 5, version: '1' });
  saved = { micro: 'lots' };
  await assert.rejects(store.read());
});
