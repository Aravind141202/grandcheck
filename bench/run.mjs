// Before and after: the rules alone, then rules plus the AI listener, on the same sentences.
//   node bench/run.mjs                               rules only
//   node bench/run.mjs https://your-site             adds the AI listener running on that site
import { readFileSync, writeFileSync } from 'node:fs';
import { spokenAmounts, classifyStory } from '../app/js/parse.js';
import { checkMessage } from '../app/js/rules.js';
import { hideNumbers } from '../app/js/aifields.js';

const site = process.argv[2]?.replace(/\/$/, '');
const sentences = JSON.parse(readFileSync(new URL('./sentences.json', import.meta.url), 'utf8'));
const failures = { calls: 0, failed: 0 };

async function ai(task, text) {
  if (!site) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    failures.calls += 1;
    const res = await fetch(`${site}/api/understand`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task, text: hideNumbers(text) }) });
    if (res.ok) return (await res.json()).result;
    if (res.status !== 429) { failures.failed += 1; console.log(`  AI call failed: ${res.status} ${(await res.text()).slice(0, 120)}`); return null; }
    await new Promise(done => setTimeout(done, 61000)); // the rate limit: wait a minute
  }
  failures.failed += 1;
  return null;
}

// Each group: what the rules say, what the app says with the AI filling the gaps, and what is right.
const groups = {
  'Spoken amounts read correctly': { list: sentences.amount, task: 'story', rules: s => spokenAmounts(s.text).at(-1) ?? null, both: (r, a) => r ?? a?.amount ?? null, right: (got, s) => got === s.want },
  'Scam type recognised': { list: sentences.scamType, task: 'story', rules: s => classifyStory(s.text).scam?.id ?? null, both: (r, a) => r ?? a?.scam ?? null, right: (got, s) => got === s.want },
  'Scam messages flagged': { list: sentences.scamMessage, task: 'check', rules: s => checkMessage(s.text).verdict, both: (r, a) => (a?.scam ? 'HIGH_RISK' : r), right: got => got === 'HIGH_RISK' || got === 'WARNING' },
  'Ordinary messages left alone': { list: sentences.ordinaryMessage, task: 'check', rules: s => checkMessage(s.text).verdict, both: (r, a) => (r !== 'HIGH_RISK' && a?.scam ? 'HIGH_RISK' : r), right: got => got !== 'HIGH_RISK' },
};

const report = { when: new Date().toISOString(), site: site || null, groups: {} };
for (const [name, g] of Object.entries(groups)) {
  let rules = 0, both = 0;
  const misses = [];
  for (const s of g.list) {
    const r = g.rules(s);
    // The app asks for a second opinion only when the rules did not already say high risk.
    const a = g.task === 'check' && r === 'HIGH_RISK' ? null : await ai(g.task, s.text);
    const combined = g.both(r, a);
    if (g.right(r, s)) rules += 1;
    if (g.right(combined, s)) both += 1; else misses.push({ text: s.text, want: s.want, rules: r, ai: a });
  }
  report.groups[name] = { total: g.list.length, rules, withAi: site ? both : null, misses };
  console.log(`${name.padEnd(32)} rules ${rules}/${g.list.length}${site ? `   with AI ${both}/${g.list.length}` : ''}`);
}
const authors = Object.values(sentences).filter(Array.isArray).flat().reduce((n, s) => ({ ...n, [s.writtenBy]: (n[s.writtenBy] || 0) + 1 }), {});
console.log('Sentences by author:', JSON.stringify(authors));
if (site) {
  console.log(`AI calls: ${failures.calls}, failed: ${failures.failed}`);
  writeFileSync(new URL('./last-result.json', import.meta.url), JSON.stringify({ ...report, authors, ...failures }, null, 2));
}
