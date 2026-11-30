// When her story does not name the trick, she is not asked to rephrase it. She is asked short yes/no
// questions instead, one at a time, so any way of speaking still reaches an answer.
import { SCAM_LIST, classifyStory, spokenAmounts } from './parse.js';
import { log } from './rules.js';

export const PROBES = [
  { id: 'digital_arrest', ta: 'அவர்கள் போலீஸ் அல்லது அதிகாரி என்று சொன்னார்களா?', en: 'Did they say they were police or an officer?' },
  { id: 'otp', ta: 'அவர்கள் OTP அல்லது PIN கேட்டார்களா, அல்லது ஒரு ஆப் போடச் சொன்னார்களா?', en: 'Did they ask for an OTP or PIN, or ask you to install an app?' },
  { id: 'kyc', ta: 'வங்கிக் கணக்கு அல்லது கரண்ட் நிறுத்தப்படும் என்று சொன்னார்களா?', en: 'Did they say your bank account or electricity would be stopped?' },
  { id: 'relative', ta: 'குடும்பத்தில் ஒருவர் ஆபத்தில் இருப்பதாகச் சொன்னார்களா?', en: 'Did they say someone in your family was in trouble?' },
  { id: 'investment', ta: 'பணம் போட்டால் லாபம் வரும் என்று சொன்னார்களா?', en: 'Did they promise profit if you put in money?' },
  { id: 'lottery', ta: 'பரிசு விழுந்திருக்கிறது என்று சொன்னார்களா?', en: 'Did they say you had won a prize?' },
  { id: 'job', ta: 'வேலை அல்லது கடன் தருவதாகச் சொன்னார்களா?', en: 'Did they offer you a job or a loan?' },
  { id: 'customer_care', ta: 'பணத்தைத் திருப்பித் தரும் கஸ்டமர் கேர் என்று சொன்னார்களா?', en: 'Did they say they were customer care giving a refund?' },
];

export const DONE_LINE = { ta: 'பரவாயில்லை. மோசடி வகை தெரியாவிட்டாலும் புகார் செய்யலாம்.', en: 'That is fine. You can report it even without knowing the type of trick.' };

// The question to ask now, or null: only after she has told something that named no known trick.
export function openProbe(c) {
  if (c.scam || !c.storyParts.length) return null;
  const asked = c.probed || [];
  return PROBES.find(p => !asked.includes(p.id)) || null;
}

// The speech engine also offers other readings of what she said. They fill a gap, or, where they
// give a different sum of money, make the app ask her. They never replace what the first reading said.
export function secondHearing(text, others = []) {
  const top = spokenAmounts(text).at(-1) ?? null;
  const out = {};
  for (const other of others) {
    const amount = spokenAmounts(other).at(-1);
    if (!out.amount && amount && amount !== top) out.amount = amount;
    const scam = !classifyStory(text).scam && classifyStory(other).scam;
    if (!out.scam && scam) out.scam = scam.id;
  }
  return out;
}

export function answerProbe(c, answer) {
  const probe = openProbe(c);
  if (!probe || !['yes', 'no', 'unsure'].includes(answer)) return { ok: false };
  c.probed = [...(c.probed || []), probe.id];
  if (answer === 'yes') {
    const found = SCAM_LIST.find(s => s.id === probe.id);
    c.scam = { ...found, hits: [], asked: true };
    log(c, 'Scam type (her yes/no answer)', 'pass', `${found.label}. She said yes to: ${probe.en}`);
    return { ok: true, scam: c.scam };
  }
  log(c, 'Yes/no question', 'pass', `${answer === 'no' ? 'No' : 'Not sure'}: ${probe.en}`);
  return { ok: true, done: !openProbe(c) };
}
