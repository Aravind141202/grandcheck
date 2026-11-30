// What is done and what is left after a scam. A step counts only when she marks it:
// the app cannot see a call, an email or a government form.
export const STEPS = [
  { id: 'called', ta: '1930-க்கு அழைப்பது', en: 'Call 1930', doTa: '1930-க்கு அழையுங்கள்', doEn: 'call 1930' },
  { id: 'notice', ta: 'வங்கிக்கு எழுத்தில் தெரிவிப்பது', en: 'Tell your bank in writing', doTa: 'வங்கிக்கு அறிவிப்பை அனுப்புங்கள்', doEn: 'send the notice to your bank' },
  { id: 'filed', ta: 'cybercrime.gov.in-ல் புகார்', en: 'File at cybercrime.gov.in', doTa: 'cybercrime.gov.in-ல் புகாரைப் பதிவு செய்யுங்கள்', doEn: 'file the complaint at cybercrime.gov.in' },
  { id: 'evidence', ta: 'ஆதாரங்களை வைத்திருப்பது', en: 'Keep your evidence', doTa: 'ஆதாரங்களைச் சேமியுங்கள்', doEn: 'keep your evidence' },
  { id: 'family', ta: 'குடும்பத்தினரிடம் சொல்வது', en: 'Tell your family', doTa: 'குடும்பத்தினரிடம் சொல்லுங்கள்', doEn: 'tell your family' },
];

export function progress(c, evidenceNeeded = 4) {
  const done = id => (id === 'evidence' ? (c.evidence?.length || 0) >= evidenceNeeded
    : !!c.done?.[id] || (id === 'called' && !!c.ack)); // the acknowledgement number comes from that call
  const items = STEPS.map(s => ({ ...s, done: done(s.id) }));
  return { items, count: items.filter(i => i.done).length, next: items.find(i => !i.done) || null };
}

// The answer to "what is left?", short enough to hear once.
export function whatsLeft(c, evidenceNeeded) {
  const { items, count, next } = progress(c, evidenceNeeded);
  if (!next) return { ta: 'ஐந்து வேலைகளும் முடிந்ததாகக் குறித்துள்ளீர்கள். 30 நாட்களில் வங்கி பதில் தரவில்லை என்றால், RBI குறைதீர்ப்பாளரிடம் புகார் செய்யுங்கள்.', en: 'You have marked all five steps done. If your bank does not reply in 30 days, complain to the RBI Ombudsman.' };
  const after = items.filter(i => !i.done && i.id !== next.id).length;
  return {
    ta: `${items.length}-ல் ${count} வேலை முடிந்தது. அடுத்தது: ${next.doTa}.${after ? ` அதன் பிறகு இன்னும் ${after} உள்ளது.` : ''}`,
    en: `${count} of ${items.length} steps done. Next: ${next.doEn}.${after ? ` After that, ${after} more.` : ''}`,
  };
}

// A short question about the next step, in Tamil, Tanglish, English or Hindi. A story is longer.
export function asksWhatsLeft(text) {
  const t = String(text || '').toLowerCase().replace(/[?.!,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 8) return false;
  return /\bwhat(?:'s|’s| is)? (?:left|next|pending|remaining)\b|\bwhat (?:do|should) i do (?:now|next)\b|\bnext step\b|அடுத்து என்ன|அடுத்தது என்ன|என்ன பாக்கி|பாக்கி என்ன|இன்னும் என்ன (?:செய்ய|பண்ண|இருக்கு|பாக்கி)|(?:இப்போ|இப்போது|இனி|இனிமே) என்ன (?:செய்ய|பண்ண)|aduthu enna|enna (?:baaki|bakki|pending)|(?:ippo|ini) enna (?:seiya|panna|pannanum|seiyanum)|अब क्या|आगे क्या/.test(t);
}
