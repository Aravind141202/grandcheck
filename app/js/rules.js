// GrandCheck Golden Hour — the rules engine.
// Code, not AI, decides what goes into the complaint. Every decision is logged
// to a trace so the user (and judges) can see exactly why.
import {
  parseBankSms, spokenAmounts, spokenPhones, classifyStory, spokenTime, detectBank,
  parseCorrection, maskSecrets, wordsToDigits, isUTR, isVPA, isIndianMobile, SCAM_LIST,
} from './parse.js';
import {
  stripWarnings, safetyFlags, familyCall, asksSecrecy, payFirstTrick, links, lifeCertificate, mentionsApk,
} from './safety.js';

export const GOLDEN_HOUR_MIN = 60;
const SCAMMER_CUE = /avanga|avan\b|அவங்க|அவர|scammer|fraud|police|caller|\bhis\b|\bher\b|\btheir\b|उन|उस/i;
const MONEY_CUE = /rupee|\brs\b|₹|ரூபாய்|roobai|रुपये|aayiram|ayiram|ஆயிர|thousand|lakh|latch|லட்ச|hazaar|hazar|हजार|हज़ार|लाख|pochu|போச்சு|anuppi|அனுப்பி|sent|lost|paid|transfer|कट|भेज|panam|பணம்|paise|पैसे|amount|thogai|தொகை/i;
const inr = n => `₹${Number(n).toLocaleString('en-IN')}`;

export function newCase() {
  return {
    sms: null, extra: [], story: '', storyParts: [],
    amount: null, amountSource: null, spokenAmount: null, mismatch: null,
    utr: null, vpa: null, payee: null, acctLast: null, bank: null,
    when: null, timeKnown: false, timeSource: null, demo: false,
    suspectPhone: null, scam: null, contact: null, doubt: null,
    ack: '', done: {}, evidence: [], trace: [], lastSpokenField: null,
    voiceTurns: 0, typedTurns: 0, started: false,
  };
}

export function log(c, rule, status, detail) {
  c.trace.push({ t: new Date().toTimeString().slice(0, 8), rule, status, detail });
}

function txnDate(sms, now) {
  if (!sms || (!sms.date && !sms.time)) return null;
  let d;
  if (sms.date) {
    d = new Date(sms.date.y ?? new Date(now).getFullYear(), sms.date.m - 1, sms.date.d);
    if (sms.date.y === null && d.getTime() > now) d.setFullYear(d.getFullYear() - 1);
  } else d = new Date(now);
  if (sms.time) d.setHours(sms.time.h, sms.time.min, 0, 0);
  else d.setHours(0, 0, 0, 0);
  if (!sms.date && d.getTime() > now) d.setDate(d.getDate() - 1);
  return { when: d, timeKnown: !!sms.time };
}

// Forget what came from the previous SMS, so two payments are never blended together.
function clearSms(c) {
  if (c.amountSource === 'sms') { c.amount = null; c.amountSource = null; }
  if (c.utr === c.sms.utr) c.utr = null;
  c.vpa = null; c.payee = null; c.acctLast = null; c.mismatch = null;
  dropSpoken(c);
  if (c.sms.bank) c.bank = null;
  if (c.timeSource === 'sms') { c.when = null; c.timeKnown = false; c.timeSource = null; }
}

// Step 1: the forwarded bank SMS.
export function applySms(c, text, sender = '', now = Date.now()) {
  const s = parseBankSms(maskSecrets(text), sender);
  if (!s.raw) { log(c, 'SMS present', 'fail', 'No SMS pasted'); return c; }
  if (s.isCredit) { log(c, 'Is a debit SMS', 'fail', 'This SMS says money was received, so it was not added'); return c; }
  if (!s.amount && !s.utr) { log(c, 'Bank SMS', 'fail', 'No amount or reference number found, so nothing was changed'); return c; }
  if (c.sms) clearSms(c);
  c.sms = s;
  if (s.utr) c.extra = c.extra.filter(p => p.utr !== s.utr);
  log(c, 'Is a debit SMS', s.isDebit ? 'pass' : 'warn', s.isDebit ? 'Found debit words (debited / sent / trf to)' : 'No debit words. Is this the right SMS?');
  if (s.amount) {
    c.amount = s.amount; c.amountSource = 'sms';
    log(c, 'Amount from SMS', 'pass', inr(s.amount));
    if (c.spokenAmount && c.spokenAmount !== s.amount) flagMismatch(c);
  } else log(c, 'Amount from SMS', 'fail', 'No amount found. Will ask by voice');
  if (s.utr) { c.utr = s.utr; log(c, 'UTR / UPI ref is 12 digits', isUTR(s.utr) ? 'pass' : 'fail', s.utr); }
  else log(c, 'UTR / UPI ref is 12 digits', 'fail', 'Not found. Will ask by voice');
  if (s.vpa) { c.vpa = s.vpa; log(c, 'Payee UPI ID format', isVPA(s.vpa) ? 'pass' : 'fail', s.vpa); }
  if (s.payee) { c.payee = s.payee; log(c, 'Payee name', 'pass', s.payee); }
  if (s.acctLast) { c.acctLast = s.acctLast; log(c, 'Your account (last digits)', 'pass', `XX${s.acctLast}`); }
  if (s.bank) { c.bank = s.bank; log(c, 'Bank identified', 'pass', `${s.bank.name} (from ${s.bank.via})`); }
  else if (!c.bank) log(c, 'Bank identified', 'fail', 'Unknown bank. Will ask');
  const d = txnDate(s, now);
  if (d) {
    c.when = d.when; c.timeKnown = d.timeKnown; c.timeSource = 'sms';
    log(c, 'Date of payment', d.timeKnown ? 'pass' : 'warn', d.timeKnown ? d.when.toLocaleString('en-IN') : `${d.when.toLocaleDateString('en-IN')} (no time in SMS, will ask)`);
  }
  return c;
}

// More payments in the same scam (digital arrest victims often pay several times).
export function addPayment(c, text, now = Date.now()) {
  if (!c.sms) { applySms(c, text, '', now); return { ok: !!c.sms }; }
  const s = parseBankSms(maskSecrets(text));
  if (s.isCredit) { log(c, 'Extra payment', 'fail', 'That SMS says money was received'); return { ok: false, reason: 'credit' }; }
  if (!s.amount) { log(c, 'Extra payment', 'fail', 'No amount found in that SMS'); return { ok: false, reason: 'no_amount' }; }
  const d = txnDate(s, now);
  // The SMS for a payment she had only spoken about takes the place of the spoken entry.
  const spoken = c.extra.findIndex(p => p.spokenOnly && p.amount === s.amount);
  if (spoken >= 0) c.extra.splice(spoken, 1);
  const same = p => (s.utr && p.utr === s.utr) || p.raw === s.raw ||
    (!s.utr && !p.utr && p.amount === s.amount && String(p.when) === String(d?.when ?? null));
  if (payments(c).some(same)) { log(c, 'Extra payment', 'warn', 'This payment is already in the case'); return { ok: false, reason: 'duplicate' }; }
  c.extra.push({ amount: s.amount, utr: s.utr, vpa: s.vpa, payee: s.payee, when: d ? d.when : null, timeKnown: !!d?.timeKnown, raw: s.raw });
  log(c, 'Extra payment added', 'pass', `${inr(s.amount)}${s.utr ? `, UTR ${s.utr}` : ''} → total ${inr(totalAmount(c))}`);
  return { ok: true };
}

export function payments(c) {
  const first = c.amount || (c.sms && c.utr)
    ? [{ amount: c.amount, utr: c.utr, vpa: c.vpa, payee: c.payee, when: c.when, timeKnown: c.timeKnown, raw: c.sms?.raw }] : [];
  return [...first, ...(c.extra || [])];
}
export const totalAmount = c => payments(c).reduce((sum, p) => sum + (p.amount || 0), 0);

// The clocks and deadlines run from the earliest payment.
export function earliestPayment(c, needTime = false) {
  const all = [{ when: c.when, timeKnown: c.timeKnown }, ...(c.extra || [])].filter(p => p.when && (!needTime || p.timeKnown));
  return all.sort((a, b) => new Date(a.when) - new Date(b.when))[0] || null;
}

// The amounts differ. Only she knows whether it is the same payment, so she is asked.
function flagMismatch(c) {
  const spoken = c.spokenAmount;
  if (c.mismatch && c.mismatch.spoken === spoken && c.mismatch.sms === c.amount) return;
  // A figure that already matches a listed payment, or the total, needs no question.
  if (spoken === totalAmount(c) || payments(c).some(p => p.amount === spoken)) return;
  dropSpoken(c);
  c.mismatch = { spoken, sms: c.amount };
  log(c, 'Spoken amount vs SMS amount', 'warn', `She said ${inr(spoken)}, SMS says ${inr(c.amount)} → asking: same payment, another, or not sure?`);
}
function dropSpoken(c) { c.extra = (c.extra || []).filter(p => !p.spokenOnly); }
export const amountPending = c => !!c.mismatch && !c.mismatch.answer;
export const amountUnconfirmed = c => !!c.mismatch && (!c.mismatch.answer || c.mismatch.answer === 'unsure');

// Her answer, in a few words of Tamil, Hindi, English or a mix. "Not sure" is checked first,
// then "another", so "not the same" is never read as "same".
export function parseMismatchAnswer(text) {
  const t = String(text || '').toLowerCase().replace(/़/g, '').trim();
  if (!t || t.split(/\s+/).length > 10) return null;
  if (/not sure|no idea|don'?t know|do not know|confus|can'?t remember|theriya|therila|தெரியல|தெரியவில்லை|தெரியாது|உறுதி(யா|யாக)? ?(இல்ல|தெரிய)|நாட் ஷ|ஞாபகம் இல்ல|पता नही|याद नही|pata nahi/.test(t)) return 'unsure';
  if (/another|different|second one|second payment|separate|not (the )?same|same (illa|illai|alla)|\bvera\b|\bveru\b|innoru|innonnu|வேற|வேறு|தனி (?:பணம்|பேமெண்ட்)|இன்னொரு|இன்னொன்று|இன்னொண்ணு|அனதர்|இரண்டாவது|not that|दूसर|अलग|doosra|dusra|alag/.test(t)) return 'another';
  if (/\bsame\b|\bathe\b|\badhe\b|adhu ?(than|thaan|dhaan)|athu ?than|ore panam|அதே|அது ?தான்|ஒன்று ?தான்|ஒன்னு ?தான்|ஒரே|சேம்|அந்த ?(?:பணம்|காசு) ?தான்|that one|that only|same one|वही|एक ही|\bwahi\b|ek hi/.test(t)) return 'same';
  return null;
}

export function answerMismatch(c, answer) {
  if (!c.mismatch || !['same', 'another', 'unsure'].includes(answer)) return { ok: false };
  const { spoken, sms } = c.mismatch;
  dropSpoken(c);
  c.mismatch = { spoken, sms, answer };
  // If that payment's own SMS has since been added, it is already listed.
  if (answer === 'another' && !payments(c).some(p => p.amount === spoken)) c.extra.push({ amount: spoken, utr: null, vpa: null, payee: null, when: null, timeKnown: false, raw: null, spokenOnly: true });
  const detail = { same: `Same payment → SMS amount ${inr(sms)} (the bank record)`, another: `Another payment → ${inr(sms)} and ${inr(spoken)} kept separately`, unsure: `Not sure → ${inr(sms)} marked "not confirmed" on the call sheet` }[answer];
  log(c, 'Her answer about the amount', answer === 'unsure' ? 'warn' : 'pass', detail);
  return { ok: true, answer };
}

// Step 2: what she says happened (any mix of Tamil / Hindi / English).
// `heard` is what the AI listener reported, already checked. It fills only what the rules did not find,
// and where the two disagree about money she is asked.
export function applyStory(c, input, now = Date.now(), heard = {}) {
  const text = maskSecrets(input);
  c.doubt = null;
  c.story = [c.story, text].filter(Boolean).join(' ');
  c.storyParts.push(text);
  const { scam, contact } = classifyStory(c.story);
  if (scam && c.scam?.id !== scam.id) log(c, 'Scam type (keyword rules)', 'pass', `${scam.label}. Heard: ${scam.hits.join(', ')}`);
  if (scam) c.scam = scam;
  if (!c.scam && heard.scam) {
    const found = SCAM_LIST.find(s => s.id === heard.scam);
    if (found) { c.scam = { ...found, hits: [], ai: true }; log(c, `Scam type (${heard.scamBy || 'AI listening'})`, 'pass', `${found.label}. Keyword rules found none`); }
  }
  if (contact && c.contact?.id !== contact.id) log(c, 'How they contacted', 'pass', contact.label);
  if (contact) c.contact = contact;

  const phones = spokenPhones(text);
  if (phones.length) {
    const p = phones[phones.length - 1];
    // A number already noted is only replaced when she clearly means the scammer's.
    if (!c.suspectPhone || c.suspectPhone === p || SCAMMER_CUE.test(text)) {
      c.suspectPhone = p; c.lastSpokenField = 'phone';
      log(c, 'Scammer phone: 10 digits, starts 6-9', isIndianMobile(p) ? 'pass' : 'warn', p);
    } else log(c, 'Another phone number heard', 'warn', `Kept ${c.suspectPhone}. Heard ${p} without saying it is the scammer's`);
  }

  // A 12-digit group is a UTR, unless it is a mobile number written with 91 in front.
  const long = wordsToDigits(text).match(/(?<!\d)(?:\d[\s-]?){11}\d(?!\d)/);
  const utr = long && long[0].replace(/\D/g, '');
  if (!c.utr && utr && !/^91[6-9]/.test(utr) && !spokenPhones(long[0]).length) {
    c.utr = utr; c.lastSpokenField = 'utr'; log(c, 'UTR from voice', 'pass', utr);
  }

  // A dialled code such as *401* is never money.
  const amts = spokenAmounts(text.replace(/(\*{1,2}|##|(?<![a-z])star )\s?\d{2,3}[\s*#\d]*/gi, ' '));
  // A bare number counts only as an answer to "how much?"; otherwise it needs a money word.
  const byRules = amts.length && (!c.amount || MONEY_CUE.test(text)) ? amts[amts.length - 1] : null;
  const byAi = !amts.length && heard.amount ? heard.amount : null;
  const a = byRules ?? byAi;
  if (a) {
    c.spokenAmount = a;
    if (c.amountSource === 'sms') {
      if (c.amount !== a) flagMismatch(c);
      else {
        if (amountUnconfirmed(c)) c.mismatch = null; // she now says the SMS figure
        log(c, 'Spoken amount vs SMS amount', 'pass', 'They match');
      }
    } else {
      c.amount = a; c.amountSource = 'voice'; c.lastSpokenField = c.lastSpokenField || 'amount';
      log(c, byAi ? `Amount from voice (${heard.amountBy || 'AI listening'})` : 'Amount from voice', 'pass', `${inr(a)} (read back to confirm)`);
      if (byRules && heard.amount && heard.amount !== byRules) {
        c.doubt = heard.amount;
        const other = heard.amountBy || 'AI';
        log(c, `Rules and ${other} heard different amounts`, 'warn', `Rules ${inr(byRules)}, ${other} ${inr(heard.amount)}. She is asked`);
      }
    }
  }

  if (!c.bank) {
    const b = detectBank('', text);
    if (b) { c.bank = { ...b, via: 'her words' }; log(c, 'Bank identified', 'pass', `${b.name} (from her words)`); }
  }

  if (!c.timeKnown || c.timeSource === 'voice') {
    const tm = spokenTime(text);
    if (tm) {
      const d = c.when ? new Date(c.when) : new Date(now);
      d.setHours(tm.h, tm.min, 0, 0);
      if (!c.when && d.getTime() > now) d.setDate(d.getDate() - 1);
      c.when = d; c.timeKnown = true; c.timeSource = 'voice';
      log(c, 'Time from voice', 'pass', d.toLocaleString('en-IN'));
    }
  }
  return c;
}

// Step 3: one-field correction ("kadaisi number 8 illa 9").
export function applyCorrection(c, text) {
  const k = parseCorrection(text);
  if (!k) return { ok: false };
  c.doubt = null;
  if (k.kind === 'amount') {
    if (c.amountSource === 'sms') { log(c, 'Amount correction', 'warn', 'Kept the SMS amount. The bank record wins'); return { ok: false, reason: 'sms_amount_locked' }; }
    c.amount = k.to; c.amountSource = 'voice';
    log(c, 'Amount corrected by voice', 'pass', inr(k.to));
    return { ok: true, field: 'amount' };
  }
  const field = k.field || (c.lastSpokenField === 'utr' || !c.suspectPhone ? 'utr' : 'phone');
  const key = field === 'phone' ? 'suspectPhone' : 'utr';
  const v = c[key];
  if (!v) return { ok: false, reason: 'nothing_to_correct' };
  if (field === 'utr' && c.sms?.utr === v) { log(c, 'UTR correction', 'warn', 'Kept the SMS UTR. The bank record wins'); return { ok: false, reason: 'sms_utr_locked' }; }
  if (k.from && v.slice(-1) !== k.from) { log(c, 'Last-digit correction', 'warn', `Last digit is ${v.slice(-1)}, not ${k.from}. No change`); return { ok: false, reason: 'from_mismatch', last: v.slice(-1) }; }
  c[key] = v.slice(0, -1) + k.to;
  log(c, `Last digit of ${field === 'phone' ? 'scammer phone' : 'UTR'} corrected`, 'pass', `${v} → ${c[key]}`);
  return { ok: true, field, value: c[key] };
}

// What is still missing, in the order we ask for it by voice.
export function missingFields(c) {
  const m = [];
  if (!c.amount) m.push('amount');
  if (!c.utr) m.push('utr');
  if (!c.bank) m.push('bank');
  if (!c.timeKnown) m.push('when');
  if (!c.scam) m.push('scam');
  return m;
}

// Plain-English summary of what was understood: the subtitle for any language.
export function understood(c) {
  return [
    c.contact && c.contact.label,
    c.scam && c.scam.label,
    c.amount && `${inr(c.amount)} (${c.amountSource === 'sms' ? 'from SMS' : 'from voice'})`,
    c.suspectPhone && `scammer phone ${c.suspectPhone}`,
    c.utr && `UTR ${c.utr}`,
    c.bank && c.bank.name,
  ].filter(Boolean).join(' · ');
}

export function goldenHour(c, now = Date.now()) {
  const first = earliestPayment(c, true);
  if (!first) return { known: false };
  const mins = Math.max(0, Math.floor((now - new Date(first.when).getTime()) / 60000));
  return { known: true, mins, left: GOLDEN_HOUR_MIN - mins, inside: mins <= GOLDEN_HOUR_MIN };
}

const fmt = (d, timeKnown = true) => (d ? new Date(d).toLocaleString('en-IN', timeKnown ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }) : '');

export function narrative(c) {
  const paid = payments(c).map(p => [
    p.amount ? inr(p.amount) : 'an amount', p.vpa ? ` to UPI ID ${p.vpa}` : '', p.payee ? ` (${p.payee})` : '',
    p.when ? ` on ${fmt(p.when, p.timeKnown)}` : '', p.utr ? `, UTR ${p.utr}` : '',
  ].join(''));
  return [
    c.contact ? `I was contacted by ${c.contact.label.toLowerCase()}` : 'I was contacted',
    c.suspectPhone ? ` from ${c.suspectPhone}` : '',
    c.scam ? `. This was a suspected scam: ${c.scam.label}` : '. I believe this was a scam',
    paid.length ? `. I was deceived into paying, or lost, ${paid.join('; and ')}` : '',
    paid.length > 1 ? `. Total ${inr(totalAmount(c))}` : '',
    '. I request that these transactions be traced and the money frozen.',
  ].join('');
}

// The amount as written in the complaint, saying plainly when it is not settled.
function amountText(c, p, i) {
  if (!p.amount) return '';
  if (p.spokenOnly) return `${inr(p.amount)} (spoken only, no SMS yet)`;
  if (i === 0 && amountUnconfirmed(c)) return `${inr(p.amount)} (not confirmed: ${inr(c.mismatch.spoken)} was also said)`;
  return inr(p.amount);
}

// The complaint packet, ordered like a cybercrime.gov.in financial fraud complaint.
export function buildPacket(c) {
  const first = earliestPayment(c);
  const when = first ? fmt(first.when, first.timeKnown) : '';
  const list = payments(c);
  const txn = list.flatMap((p, i) => {
    const n = list.length > 1 ? ` (payment ${i + 1})` : '';
    return [
      [`Transaction ID / UTR${n}`, p.utr || ''],
      [`Amount${n}`, amountText(c, p, i)],
      [`Date and time${n}`, fmt(p.when, p.timeKnown)],
    ];
  });
  return [
    { section: 'Incident details', fields: [
      ['Category', 'Online Financial Fraud'],
      ['Sub-category (suggested)', c.scam ? c.scam.sub : ''],
      ['Date and time of incident', when],
      ['How you were contacted', c.contact ? c.contact.label : ''],
      ['Description (English)', narrative(c)],
      ['Her own words', c.story],
    ] },
    { section: 'Suspect details', fields: [
      ['Suspect mobile number', c.suspectPhone || ''],
      ['Suspect UPI ID', c.vpa || ''],
      ['Suspect name (as shown in SMS)', c.payee || ''],
    ] },
    { section: 'Transaction details', fields: [
      ['Bank / wallet', c.bank ? c.bank.name : ''],
      ['Your account (last digits)', c.acctLast ? `XX${c.acctLast}` : ''],
      ...(txn.length ? txn : [['Transaction ID / UTR', c.utr || ''], ['Amount', '']]),
      ['Mode', c.vpa || /upi/i.test(c.sms?.raw || '') ? 'UPI' : ''],
      ['1930 / portal acknowledgement number', c.ack || ''],
    ] },
  ];
}

export const readyFields = c => buildPacket(c).reduce((n, s) => n + s.fields.filter(f => f[1]).length, 0);

// ---------- Tab 2: "Is this real?" (the Round 1 check) ----------
// Sample list for tests and demos. A real user starts with an empty list that family fills in.
export const TRUSTED_SENDERS = ['AD-MYBANK', 'VM-TNEBIL', 'JD-HDFCBK', 'VM-SBIINB'];
export function checkMessage(text, sender = '', trusted = []) {
  const low = String(text || '').toLowerCase().replace(/़/g, '');
  const asked = stripWarnings(text); // "never share your OTP" is a warning, not a request
  const trace = [];
  const r = (rule, bad, detail, note = false) => trace.push({ rule, status: bad ? 'fail' : note ? 'warn' : 'pass', detail });

  const link = links(text);
  const badLink = /(bit\.ly|tinyurl|wa\.me|\b[a-z0-9-]+\.(xyz|top|click|cc|info)\b)/i.test(low) || mentionsApk(text);
  // Any link that is not a known company's own address is a reason to be careful.
  const strangeLink = badLink || link.unofficial.length > 0 || (!link.all.length && /(https?:\/\/|www\.)/i.test(low));
  r('Contains a risky link or app file', badLink || !!link.lookalike,
    link.lookalike ? `${link.lookalike} borrows a known name but is not its official address`
      : badLink ? 'Short links and app files are a common scam trick' : strangeLink ? 'There is a link. Open the official app instead of tapping it' : 'No risky link found', strangeLink);

  const secret = '(otp|\\bpin\\b|password|\\bcvv\\b|kyc|card (?:number|details)|(?:four|six|4|6)[- ]?digit (?:code|number)|verification code|code (?:you )?(?:have )?(?:just )?(?:received|got)|code (?:jo )?aaya|jo code|ஓடிபி|பின் நம்பர்|பின் எண்|ஏடிஎம் பின்|கார்டு எண்|பின் சொல்|(?:ஆறு|நாலு|நான்கு|6|4) ?(?:இலக்க|டிஜிட்)|(?:போன்ல|போனுக்கு|மொபைல்ல) வந்த (?:நம்பர்|எண்|கோடு)|ओटीपी|केवाईसी)';
  const verb = '(\\bshare\\b|\\bsend\\b|\\btell\\b|\\bgive\\b|\\bupdate\\b|\\bverify\\b|\\benter(?:ing)?\\b|\\bsubmit\\b|\\bconfirm\\b|\\bcomplete\\b|sollunga|solunga|\\bsollu\\b|anuppunga|anupunga|kudunga|kekk|kekur|kett|ketk|\\bbatao\\b|bataiye|\\bbhejo\\b|சொல்|அனுப்ப|கேட்|கேக்|बताएं|बताइए|बताओ|भेजें|भेजो|मांग)';
  // A caller described out loud: "they are asking for my OTP".
  const caller = '(?<!if )\\b(?:they|he|she|caller|someone|somebody|man|woman|officer)\\s+(?:is\\s+|are\\s+|was\\s+)?(?:ask|want|need)\\w*';
  // A request is an action word close to a secret word, in either order.
  const asks = new RegExp(`${verb}[^.!?]{0,40}${secret}|${secret}[^.!?]{0,25}${verb}|${caller}[^.!?]{0,40}${secret}`, 'i').test(asked) ||
    /(anydesk|teamviewer|quick ?support|rustdesk|screen ?shar|(install|download)[^.!?]{0,30}(\bapp\b|apk))/i.test(asked) ||
    /(ஆப்|\bapp\b|ऐप)[^.!?]{0,15}(இன்ஸ்டால்|டவுன்லோட்|install|download|इंस्टॉल|डाउनलोड)[^.!?]{0,20}(சொல்|\bsol|pannu|कर)/i.test(asked);
  r('Asks for OTP / PIN / KYC / app install', asks, asks ? 'Asks for something scammers ask for' : 'Asks for nothing secret');

  const money = /(safe account|(verification|processing) fee|\b(transfer|send|pay|deposit|gpay|phonepe|paytm)\b[^!?]{0,60}?(@[a-z]{2,}|\b[6-9]\d{9}\b))/i.test(asked) ||
    new RegExp(`${caller}[^.!?]{0,40}\\b(money|rupees|send|transfer|pay)\\b`, 'i').test(asked) ||
    /(பணம்|\bpanam\b|पैसे)[^.!?]{0,30}(அனுப்ப(?!ா)|கேட்|கேக்|anupp|kekk|kett|भेज|मांग)/i.test(asked);
  r('Asks you to send money to someone', money, money ? 'Never send money because a message or a caller says so' : 'No payment request to a person');
  const regulator = /\btrai\b/i.test(low) && /disconnect|deactivat|block/i.test(low);
  const official = regulator || /(digital arrest|\bcbi\b|\bcustoms\b|\bpolice\b|\barrest|அரெஸ்ட்|போலீஸ்|போலிஸ்|காவல்துறை|money laundering|மணி லாண்ட|गिरफ्तार|पुलिस|सीबीआई)/i.test(asked);
  r('Claims police, CBI or arrest', official, official ? 'Police do not arrest or collect money by message or video call' : 'No police or arrest claim');
  const prize = /(lottery|\bprize\b|\bkbc\b|jackpot|you (?:have )?won|लॉटरी|பரிசு)/i.test(low);
  r('Promises a prize', prize, prize ? 'A prize that needs a call or a fee is a scam sign' : 'No prize offer');
  const trick = payFirstTrick(text);
  r('Offer or story that ends with you paying', !!trick, trick || 'No such offer');
  const family = familyCall(text);
  r('Family member in trouble', family === 'high', family ? 'Ask for the family code word and call them on the number you know' : 'No family emergency claim', family === 'warn');
  const flags = safetyFlags(text);
  r('Call-forwarding code', !!flags.forwarding, flags.forwarding ? `${flags.forwarding} can send your calls, and OTP calls, to a stranger` : 'No call-forwarding code');
  const certificate = lifeCertificate(text) && (strangeLink || asks || /(call|click|download|install)/i.test(asked));
  r('Life certificate or pension trick', certificate, certificate ? 'Use your bank or the official Jeevan Pramaan service, not a link or a caller' : 'No pension request');
  if (flags.installed) r('A file was installed', true, 'A file from a stranger can read your messages');

  const threat = /(blocked|suspend|deactivat|\bcut\b|disconnect|legal action|immediately|உடனே|துண்டிக்க|तुरंत|कट जा)/i.test(low);
  // "Call this number" in any of the three languages, or "press 1".
  const callThem = /call\D{0,25}\b[6-9]\d{9}\b|\b[6-9]\d{9}\b\D{0,15}(कॉल|फोन कर|அழை|ku call)|press [0-9]\b/i.test(low);
  r('Urgent threat', threat && callThem, threat ? 'Pressure to act fast. Check with the company yourself' : 'No pressure words', threat);
  const secrecy = asksSecrecy(asked);
  if (secrecy) r('Asks you to keep it secret', false, 'Tell your family before you do anything', true);
  // A warning sign only, never proof: anyone can call from a mobile number.
  const mobileBank = /^(\+?91)?[6-9]\d{9}$/.test(String(sender).replace(/[\s-]/g, '')) && /(bank|account|kyc|\bcard\b|வங்கி|बैंक)/i.test(low);
  if (mobileBank) r('"Bank" using an ordinary mobile number', false, 'Call the number printed on your card or passbook instead', true);
  const known = !!sender && trusted.map(s => s.trim().toUpperCase()).includes(sender.trim().toUpperCase());
  r('Sender in family-verified list', false, known ? `${sender} is in your family list` : `${sender || 'Unknown sender'} is not in the list`, !known);

  const high = badLink || !!link.lookalike || asks || money || official || prize || !!trick || family === 'high' ||
    !!flags.forwarding || certificate || flags.installed || (threat && (callThem || (strangeLink && !known)));
  const warning = threat || strangeLink || family === 'warn' || secrecy || mobileBank || flags.pinTip;
  const verdict = high ? 'HIGH_RISK' : warning ? 'WARNING' : known ? 'VERIFIED' : 'NO_SIGNS';
  return { verdict, trace, flags };
}
