// GrandCheck Golden Hour — deterministic parsers.
// No AI and no network: everything here is plain rules, so it runs with zero keys
// and gives the same answer every time. Works in the browser and in Node (tests).

// ---------- Banks: SMS sender header -> bank ----------
export const BANKS = {
  SBI:   { name: 'State Bank of India', site: 'https://sbi.co.in', headers: ['SBIINB', 'SBIUPI', 'SBIPSG', 'CBSSBI', 'ATMSBI'], words: ['sbi', 'state bank', 'ஸ்டேட் பேங்க்', 'एसबीआई', 'स्टेट बैंक'] },
  HDFC:  { name: 'HDFC Bank', site: 'https://www.hdfcbank.com', headers: ['HDFCBK', 'HDFCBN'], words: ['hdfc'] },
  ICICI: { name: 'ICICI Bank', site: 'https://www.icicibank.com', headers: ['ICICIB', 'ICICIT'], words: ['icici'] },
  AXIS:  { name: 'Axis Bank', site: 'https://www.axisbank.com', headers: ['AXISBK', 'AXISMR'], words: ['axis'] },
  KOTAK: { name: 'Kotak Mahindra Bank', site: 'https://www.kotak.com', headers: ['KOTAKB'], words: ['kotak'] },
  IOB:   { name: 'Indian Overseas Bank', site: 'https://www.iob.in', headers: ['IOBCHN', 'IOBANK'], words: ['indian overseas', 'iob'] },
  CANARA:{ name: 'Canara Bank', site: 'https://canarabank.com', headers: ['CANBNK'], words: ['canara'] },
  PNB:   { name: 'Punjab National Bank', site: 'https://www.pnbindia.in', headers: ['PNBSMS'], words: ['pnb', 'punjab national'] },
};

export function detectBank(sender = '', text = '') {
  const head = sender.toUpperCase().replace(/^[A-Z]{2}-/, '');
  for (const [code, b] of Object.entries(BANKS)) {
    if (b.headers.some(h => head.includes(h))) return { code, ...b, via: `sender "${sender}"` };
  }
  const low = text.toLowerCase();
  for (const [code, b] of Object.entries(BANKS)) {
    if (b.words.some(w => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(low))) return { code, ...b, via: `word "${b.words[0]}" in SMS` };
  }
  return null;
}

// ---------- Validators ----------
export const isUTR = s => /^\d{12}$/.test(String(s || ''));
export const isVPA = s => /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(String(s || ''));
export const isIndianMobile = s => /^[6-9]\d{9}$/.test(String(s || ''));

export function normalisePhone(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

// ---------- Never keep secrets ----------
// OTPs, PINs, CVVs, passwords and card numbers are masked before anything is stored, shown or shared.
// Amounts, phone numbers and UTRs must survive, or the complaint would be wrong.
const SECRET = '(?:\\botp\\b|\\bone[- ]time (?:password|code)|\\bpassword\\b|\\bpasscode\\b|\\bpin\\b|\\bcvv\\b|ஓடிபி|ओटीपी)';
const LINK = '(?:\\s*(?:is|are|code|number|no\\.?|pin|enna|hai|है|:|-|=|#))*\\s*';
const CODE = '(?<!\\d[\\s-]?)\\d(?:[\\s-]?\\d){2,7}(?![\\s-]?\\d)'; // a whole 3-8 digit number
const MONEY_AFTER = '(?!\\s*(?:rupees|rs\\b|ரூபாய்|रुपये|roobai|pochu|போச்சு|lost|कट|aayiram|ஆயிரம்|thousand|lakh|hazaar|हजार))';
const AFTER = new RegExp(`(${SECRET}${LINK})${CODE}${MONEY_AFTER}`, 'gi');
const AFTER_IS = new RegExp(`(${SECRET}(?:(?!amount|loss|lost|balance|\\bbal\\b)[^\\n]){0,60}?\\b(?:is|was)\\s*:?\\s*)${CODE}${MONEY_AFTER}`, 'gi');
const BEFORE = new RegExp(`${CODE}(?=\\s+(?:(?:is|as)\\s+)?(?:(?:your|the|my)\\s+)?${SECRET})`, 'gi');
const OTP_SMS = /\botp\b[\s\S]*(do not share|never share|valid for|valid till|expires)|(do not share|never share|valid for)[\s\S]*\botp\b/i;
// A lone 4-8 digit number that is not part of a date, amount or account number.
const LONE_CODE = /(?<![\d.,:\/-]|(?:rs|inr|₹|xx|a\/c)\s?\.?\s?)\b\d{4,8}\b(?![\d]|[.,:\/-]\d)/gi;

export function maskSecrets(text) {
  let s = String(text || '');
  if (new RegExp(SECRET, 'i').test(s)) s = wordsToDigits(s); // codes spoken as words
  if (OTP_SMS.test(s) && !/\b(debited|spent|withdrawn)\b/i.test(s)) s = s.replace(LONE_CODE, 'XXXX');
  return s
    .replace(/(\b(?:password|passcode|pwd)\b\s*(?:is|was|:|=|-)\s*)(?=\S*[\d@#$!%^&*])\S+/gi, '$1XXXX')
    .replace(/(\bpin\b[\s,:]*)(?:\d[\s-]){3,5}\d(?![\s-]?\d)/gi, '$1XXXX')
    .replace(/\b(?:\d{4}[ -]){3}\d{1,4}\b|\b\d{4}[ -]\d{6}[ -]\d{5}\b|\b\d{13,19}\b/g, m => 'XXXX' + m.replace(/\D/g, '').slice(-4))
    .replace(AFTER, '$1XXXX')
    .replace(AFTER_IS, '$1XXXX')
    .replace(BEFORE, 'XXXX');
}

// ---------- Bank debit SMS ----------
// Handles the common Indian formats (SBI, HDFC, ICICI, Axis styles) plus generic ones.
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const toNum = s => Number(String(s).replace(/,/g, ''));
const yr = y => (String(y).length === 2 ? 2000 + Number(y) : Number(y));
const DEBIT = /\b(debited|debit|sent|spent|paid|withdrawn|transferred|trf to|dr\b)/gi;

function debitAmount(text) {
  const found = [];
  for (const m of text.matchAll(/(?:(?<![a-z])rs|(?<![a-z])inr|₹)\s*[.:]?\s*(\d[\d,]*(?:\.\d{1,2})?)/gi)) {
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    // The balance or limit printed in the same SMS is never the amount lost.
    if (!/(bal(?:ance)?|avl|available|limit|lmt)\.?(?:\s*(?:is|of))?\s*[:\-]?\s*$/i.test(before)) found.push({ at: m.index, v: toNum(m[1]) });
  }
  for (const m of text.matchAll(/debited\s+(?:by|for|with)\s+(\d[\d,]*(?:\.\d{1,2})?)/gi)) found.push({ at: m.index, v: toNum(m[1]) });
  if (!found.length) return null;
  const debits = [...text.matchAll(DEBIT)].map(m => m.index);
  const distance = f => (debits.length ? Math.min(...debits.map(d => Math.abs(d - f.at))) : f.at);
  return found.sort((a, b) => distance(a) - distance(b))[0].v;
}

function smsDate(text) {
  const tries = [
    [/\b(20\d\d)[-\/.:](\d{1,2})[-\/.:](\d{1,2})\b/, m => ({ y: +m[1], m: +m[2], d: +m[3] })],
    [/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4}|\d{2})\b/, m => ({ d: +m[1], m: +m[2], y: yr(m[3]) })],
    [new RegExp(`\\b(\\d{1,2})[\\-\\s]?${MON}[\\-\\s,]*(\\d{4}|\\d{2})(?![\\d:])`, 'i'), m => ({ d: +m[1], m: MONTHS[m[2].toLowerCase()], y: yr(m[3]) })],
    [new RegExp(`\\b(\\d{1,2})[\\-\\s]?${MON}\\b`, 'i'), m => ({ d: +m[1], m: MONTHS[m[2].toLowerCase()], y: null })],
    [/\b(?:on|dt\.?|date:?)\s*(\d{1,2})[\/\-](\d{1,2})(?![\/\-.]?\d)/i, m => ({ d: +m[1], m: +m[2], y: null })],
    [/\b(\d{1,2})\/(\d{1,2})(?=\s+at\b)/i, m => ({ d: +m[1], m: +m[2], y: null })],
  ];
  for (const [re, make] of tries) {
    const m = text.match(re);
    if (!m) continue;
    const date = make(m);
    if (date.m >= 1 && date.m <= 12 && date.d >= 1 && date.d <= 31) return { date, found: m[0] };
  }
  return { date: null, found: '' };
}

export function parseBankSms(raw, sender = '') {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const out = { raw: text, isDebit: false, isCredit: false, amount: null, utr: null, vpa: null, payee: null, acctLast: null, date: null, time: null, bank: null };
  if (!text) return out;

  // Sender header pasted as the first token, e.g. "AD-HDFCBK: Sent Rs..."
  const head = text.match(/^([A-Z]{2}-[A-Z0-9]{5,6})\s*[:\-]?\s*/);
  if (head && !sender) sender = head[1];
  out.sender = sender || null;

  out.isDebit = new RegExp(DEBIT.source, 'i').test(text) && !/\bcredited to your\b/i.test(text);
  out.isCredit = !out.isDebit && /\b(credited|received|deposited)\b/i.test(text);
  out.amount = debitAmount(text);

  const utr = text.match(/(?:ref(?:erence)?\s*(?:no\.?|number)?|refno|utr|rrn|upi(?:\s*ref)?)\s*[:\-/]?\s*(\d{12})\b/i) || text.match(/\b(\d{12})\b/);
  if (utr) out.utr = utr[1];

  const vpa = text.match(/\b([a-zA-Z0-9.\-_]{2,}@[a-zA-Z][a-zA-Z0-9]{1,63})\b/);
  if (vpa && isVPA(vpa[1])) out.vpa = vpa[1];

  const acct = text.match(/(?:a\/c|acct|account|ac)\s*(?:no\.?)?\s*[:\-]?\s*[x*]*\s*(\d{3,4})\b/i);
  if (acct) out.acctLast = acct[1];

  const payee =
    text.match(/\btrf to\s+([A-Za-z][A-Za-z .]{1,40}?)\s+(?:ref|on|upi)/i) ||
    text.match(/\bto\s+(?:vpa\s+)?([A-Za-z][A-Za-z .]{1,40}?)\s+on\s/i) ||
    text.match(/;\s*([A-Za-z][A-Za-z .]{1,40}?)\s+credited/i) ||
    text.match(/UPI\/P2[AM]\/\d{12}\/([A-Za-z][A-Za-z .]{1,40})/i);
  if (payee) out.payee = payee[1].replace(/\s+(not you|if not|call|sms|ref)\b.*$/i, '').trim();

  const { date, found } = smsDate(text);
  out.date = date;
  const rest = found ? text.replace(found, ' ') : text; // so digits of the date are not read as a time
  const m = rest.match(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\s*(am|pm)?(?!\d)/i);
  if (m) {
    let h = +m[1];
    if (m[3] && /pm/i.test(m[3]) && h < 12) h += 12;
    if (m[3] && /am/i.test(m[3]) && h === 12) h = 0;
    out.time = { h, min: +m[2] };
  }

  out.bank = detectBank(sender, text);
  return out;
}

// ---------- Spoken numbers (Tamil, Hindi, English) ----------
const DIGIT_WORDS = {
  'zero': 0, 'poojyam': 0, 'பூஜ்யம்': 0, 'பூஜ்ஜியம்': 0,
  'one': 1, 'onnu': 1, 'ondru': 1, 'ஒன்று': 1, 'ஒன்னு': 1,
  'two': 2, 'rendu': 2, 'irandu': 2, 'இரண்டு': 2, 'ரெண்டு': 2,
  'three': 3, 'moonu': 3, 'moondru': 3, 'மூன்று': 3, 'மூணு': 3,
  'four': 4, 'naalu': 4, 'nangu': 4, 'நான்கு': 4, 'நாலு': 4,
  'five': 5, 'anju': 5, 'ainthu': 5, 'ஐந்து': 5, 'அஞ்சு': 5,
  'six': 6, 'aaru': 6, 'ஆறு': 6,
  'seven': 7, 'ezhu': 7, 'ஏழு': 7,
  'eight': 8, 'ettu': 8, 'எட்டு': 8,
  'nine': 9, 'onbathu': 9, 'ombodhu': 9, 'ஒன்பது': 9,
  'शून्य': 0, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9,
};
const TENS = {
  'ten': 10, 'pathu': 10, 'பத்து': 10, 'twenty': 20, 'irupathu': 20, 'இருபது': 20,
  'thirty': 30, 'muppathu': 30, 'முப்பது': 30, 'forty': 40, 'narpathu': 40, 'naarpathu': 40, 'நாற்பது': 40,
  'fifty': 50, 'aimbathu': 50, 'ஐம்பது': 50, 'sixty': 60, 'arupathu': 60, 'அறுபது': 60,
  'seventy': 70, 'ezhupathu': 70, 'எழுபது': 70, 'eighty': 80, 'embathu': 80, 'எண்பது': 80,
  'ninety': 90, 'thonnooru': 90, 'தொண்ணூறு': 90, 'hundred': 100, 'nooru': 100, 'நூறு': 100, 'sau': 100, 'सौ': 100,
  'இருபத்து': 20, 'இருபத்தி': 20, 'முப்பத்து': 30, 'முப்பத்தி': 30, 'நாற்பத்து': 40, 'நாற்பத்தி': 40, 'ஐம்பத்து': 50, 'ஐம்பத்தி': 50,
  'दस': 10, 'बीस': 20, 'पच्चीस': 25, 'तीस': 30, 'चालीस': 40, 'अडतालीस': 48, 'पचास': 50, 'साठ': 60, 'सत्तर': 70, 'अस्सी': 80, 'नब्बे': 90,
  'डेढ': 1.5, 'ढाई': 2.5, 'बारह': 12, 'पंद्रह': 15, 'अठारह': 18, 'पैंतीस': 35, 'पैंतालीस': 45, 'पचपन': 55, 'पैंसठ': 65, 'पचहत्तर': 75,
  'இருநூறு': 200, 'முந்நூறு': 300, 'நானூறு': 400, 'ஐநூறு': 500, 'அறுநூறு': 600, 'எழுநூறு': 700, 'எண்ணூறு': 800, 'தொள்ளாயிரம்': 900,
};
const MULT = {
  'thousand': 1e3, 'aayiram': 1e3, 'ayiram': 1e3, 'ஆயிரம்': 1e3, 'k': 1e3,
  'lakh': 1e5, 'lakhs': 1e5, 'latcham': 1e5, 'laksham': 1e5, 'லட்சம்': 1e5, 'லட்சத்து': 1e5,
  'crore': 1e7, 'kodi': 1e7, 'கோடி': 1e7,
  'hazaar': 1e3, 'hazar': 1e3, 'हजार': 1e3, 'लाख': 1e5, 'करोड': 1e7,
};
// Tamil often joins the number and "thousand" into one word, so split it first.
const FUSED = { 'ஐந்தாயிரம்': 5, 'ஓராயிரம்': 1, 'இரண்டாயிரம்': 2, 'ரெண்டாயிரம்': 2, 'மூவாயிரம்': 3, 'மூணாயிரம்': 3, 'நான்காயிரம்': 4, 'நாலாயிரம்': 4, 'ஐயாயிரம்': 5, 'அஞ்சாயிரம்': 5,
  'ஆறாயிரம்': 6, 'ஏழாயிரம்': 7, 'எட்டாயிரம்': 8, 'ஒன்பதாயிரம்': 9, 'பத்தாயிரம்': 10, 'இருபதாயிரம்': 20, 'முப்பதாயிரம்': 30, 'நாற்பதாயிரம்': 40, 'ஐம்பதாயிரம்': 50 };
// "ஐயாயிரத்து" (five thousand and ...) is the joining form of "ஐயாயிரம்".
const splitFused = s => Object.entries(FUSED).reduce((out, [word, n]) =>
  out.split(word).join(`${n} ஆயிரம்`).split(`${word.slice(0, -2)}த்து`).join(`${n} ஆயிரம்`), String(s || ''));
const ONE_BEFORE_MULT = ['oru', 'ஒரு', 'ek'];

// Turn digit words into digits so "ettu ombodhu" -> "8 9"; keeps everything else.
export function wordsToDigits(text) {
  return String(text || '')
    .replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x0966)) // Devanagari digits
    .split(/(\s+)/).map(tok => {
      const k = tok.toLowerCase().replace(/[.,!?।]/g, '');
      return k in DIGIT_WORDS ? String(DIGIT_WORDS[k]) : tok;
    }).join('');
}

// Find rupee amounts in speech: "48 aayiram", "48,000", "1.5 lakh", "நாற்பது எட்டு ஆயிரம்".
export function spokenAmounts(text) {
  const t = wordsToDigits(splitFused(text)).toLowerCase()
    .replace(/(?<!\d)(?:\+?91[\s-]*)?[6-9](?:[\s-]?\d){9}(?!\d)/g, ' ')        // phone numbers
    .replace(/\b\d{12,}\b|\b\d{4}[\s-]\d{4}[\s-]\d{4}\b/g, ' ')               // UTRs
    .replace(/(\d),(?=\d)/g, '$1')
    .replace(/(\d)(?=[^\d\s.,:\/-])/g, '$1 ')                                  // "48ஆயிரம்" -> "48 ஆயிரம்"
    .replace(/\b1930\b/g, ' ')                                                  // the helpline, not money
    .replace(/\b(?:19|20)\d\d\b(?=\s*(?:la\b|il\b|ல|में|mein\b|year|வருட|ஆண்டு))/g, ' ') // years
    .replace(/\b\d{1,2}:\d{2}\b|\b\d{1,2}(?=\s*(?:mani\b|மணி|baje\b|बजे|o'?clock|am\b|pm\b))/g, ' ') // clock times
    .replace(/(?:a\/c|acct|account)\s*(?:number|no\.?|ending(?: with)?)\s*[x*]*\d{3,6}/g, ' ')
    .replace(/़/g, '')                                                     // Hindi nukta: हज़ार = हजार
    .replace(/₹|\brs\b\.?|rupees?|ரூபாய்|roobai|रुपये|रुपए/g, ' ');
  const toks = t.split(/\s+/).filter(Boolean).map(x => x.replace(/[^\wऀ-ॿ஀-௿.]/g, '').replace(/\.$/, ''));
  const found = [];
  let total = null, small = null;   // total = thousands/lakhs part, small = the part below 1000
  const finish = () => {
    if (total !== null || small !== null) {
      const v = (total || 0) + (small || 0);
      if (total !== null || v >= 100) found.push(v);
    }
    total = null; small = null;
  };
  toks.forEach((w, i) => {
    if (/^\d+(\.\d+)?$/.test(w)) {
      const n = parseFloat(w);
      if (small !== null && small % 10 === 0 && small < 100 && n < 10) small += n;  // "40 8" -> 48
      else if (small !== null) { finish(); small = n; }
      else small = n;
    } else if (w === 'and' && total !== null && small === null) {
      // "two thousand and five hundred" is one amount
    } else if (ONE_BEFORE_MULT.includes(w) && toks[i + 1] in MULT) {
      small = 1;
    } else if (w in TENS) {
      if (TENS[w] === 100) small = (small || 1) * 100;
      else small = (small || 0) + TENS[w];
    } else if (w in MULT) {
      if (small !== null) { total = (total || 0) + small * MULT[w]; small = null; }
    } else finish();
  });
  finish();
  return found;
}

// Phone numbers in speech: "98765 43210", "nine eight seven..." (digit words), "+91 ...".
export function spokenPhones(text) {
  const t = wordsToDigits(text);
  const out = [];
  // Exactly one mobile number: starts 6-9 and is not part of a longer number such as a UTR.
  const re = /(?<!\d)(?:\+?91[\s-]*)?([6-9](?:[\s-]?\d){9})(?!\d)/g;
  let m;
  while ((m = re.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 30), m.index);
    // "my number is ..." is her own phone, not the scammer's.
    if (/(?:\ben\b|என்|\bmy\b|\bmera\b|मेरा)\s*(?:phone|mobile|போன்|फोन)?\s*(?:number|nambar|நம்பர்|नंबर|no\.?)?\s*(?:is\s*)?$/i.test(before)) continue;
    const d = normalisePhone(m[1]);
    if (d.length === 10) out.push(d);
  }
  return out;
}

// ---------- What happened: scam type and contact mode ----------
const SCAM_TYPES = [
  { id: 'digital_arrest', label: 'Impersonation / "digital arrest" (fake police, CBI, customs)', ta: 'போலி போலீஸ் / டிஜிட்டல் அரெஸ்ட்', sub: 'Fraud Call / Vishing',
    words: ['पुलिस', 'गिरफ्तार', 'अरेस्ट', 'पार्सल', 'digital arrest', 'டிஜிட்டல் அரெஸ்ட்', 'police', 'போலீஸ்', 'cbi', 'customs', 'court', 'arrest', 'அரெஸ்ட்', 'parcel', 'பார்சல்', 'drugs'] },
  { id: 'kyc', label: 'Fake KYC / bank update', ta: 'போலி KYC', sub: 'Internet Banking Related Fraud',
    words: ['केवाईसी', 'खाता बंद', 'kyc', 'கேஒய்சி', 'pan update', 'account block', 'blocked', 'link click', 'லிங்க்'] },
  { id: 'investment', label: 'Investment / trading scam', ta: 'முதலீட்டு மோசடி', sub: 'Demat/Depository Fraud',
    words: ['निवेश', 'शेयर', 'trading', 'share', 'stock', 'investment', 'முதலீடு', 'ipo', 'crypto', 'profit', 'லாபம்'] },
  { id: 'otp', label: 'OTP / screen-share theft', ta: 'OTP மோசடி', sub: 'UPI Related Frauds',
    words: ['ओटीपी', 'otp', 'ஓடிபி', 'anydesk', 'screen share', 'app install', 'ஆப்'] },
  { id: 'customer_care', label: 'Fake customer care', ta: 'போலி கஸ்டமர் கேர்', sub: 'Fraud Call / Vishing',
    words: ['कस्टमर केयर', 'रिफंड', 'customer care', 'refund', 'ரீஃபண்ட்', 'helpline', 'cashback'] },
  { id: 'job', label: 'Job / task scam', ta: 'வேலை மோசடி', sub: 'UPI Related Frauds',
    words: ['नौकरी', 'job', 'வேலை', 'task', 'part time', 'work from home', 'like youtube'] },
  { id: 'lottery', label: 'Lottery / prize scam', ta: 'பரிசு மோசடி', sub: 'UPI Related Frauds',
    words: ['लॉटरी', 'इनाम', 'lottery', 'prize', 'பரிசு', 'gift', 'kbc', 'won'] },
  { id: 'relative', label: 'Fake relative / friend in trouble (voice cloning)', ta: 'போலி உறவினர்', sub: 'Fraud Call / Vishing',
    words: ['बेटा', 'बेटी', 'पोता', 'son', 'மகன்', 'daughter', 'மகள்', 'grandson', 'பேரன்', 'friend', 'hospital', 'accident', 'பையன்'] },
];
export const SCAM_LIST = SCAM_TYPES;

const CONTACT = [
  { id: 'video_call', label: 'Video call', words: ['वीडियो कॉल', 'video call', 'வீடியோ கால்', 'skype', 'video'] },
  { id: 'whatsapp', label: 'WhatsApp', words: ['व्हाट्सएप', 'whatsapp', 'வாட்ஸ்அப்', 'watsapp', 'whats app'] },
  { id: 'call', label: 'Phone call', words: ['कॉल', 'फोन', 'call', 'கால்', 'phone', 'போன்', 'பேசினாங்க', 'pesinaanga'] },
  { id: 'sms', label: 'SMS', words: ['मैसेज', 'sms', 'message', 'மெசேஜ்', 'text'] },
  { id: 'website', label: 'Website / app', words: ['website', 'app', 'link', 'லிங்க்'] },
];

// English words must match as whole words ("son" must not match "sonnaaru").
// Tamil and Hindi words take suffixes, so they match as substrings.
const has = (low, w) => (/^[a-z0-9 ]+$/.test(w) ? new RegExp(`(^|[^a-z])${w}s?([^a-z]|$)`).test(low) : low.includes(w));
function hits(low, words) { return words.filter(w => has(low, w)); }

export function classifyStory(text) {
  const low = String(text || '').toLowerCase();
  let best = null;
  for (const s of SCAM_TYPES) {
    const h = hits(low, s.words);
    if (h.length && (!best || h.length > best.hits.length)) best = { ...s, hits: h };
  }
  let contact = null;
  for (const c of CONTACT) {
    const h = hits(low, c.words);
    if (h.length) { contact = { ...c, hits: h }; break; } // order = priority (video beats plain call)
  }
  return { scam: best, contact };
}

// Clock time in speech: "10 mani", "10 மணி", "10:15", "kaalaila 10" (morning), "saayangaalam 6" (evening).
const EVENING = ['shaam', 'शाम', 'raat', 'रात', 'dopahar', 'दोपहर', 'saayangaalam', 'சாயங்காலம்', 'maalai', 'மாலை', 'raathiri', 'ராத்திரி', 'night', 'evening', 'afternoon', 'madhiyam', 'மதியம்'];
const MORNING = ['kaalai', 'காலை', 'morning', 'subah', 'सुबह'];
const lastOf = (s, words) => Math.max(-1, ...words.map(w => s.lastIndexOf(w)));

export function spokenTime(text) {
  const t = wordsToDigits(text).toLowerCase();
  // A time needs a time cue: "10:15", "10 mani", "10 pm". "1.50 lakh" is money.
  const m = t.match(/(?<![\d:.])([01]?\d|2[0-3]):([0-5]\d)(?!\d)/) || t.match(/(?<![\d.])(1[0-2]|0?[1-9])\s*(?:mani\b|மணி|baje\b|बजे|o'?clock|am\b|pm\b)/);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const before = t.slice(Math.max(0, m.index - 30), m.index);
  const after = t.slice(m.index, m.index + m[0].length + 14);
  // The word closest to the number decides morning or evening.
  let evening = lastOf(before, EVENING) > lastOf(before, MORNING);
  if (lastOf(before, EVENING) < 0 && lastOf(before, MORNING) < 0) evening = lastOf(after, EVENING) >= 0 || /\d\s*pm\b/.test(after);
  if (/\d\s*pm\b/.test(after)) evening = true;
  if (evening && h < 12) h += 12;
  return { h, min };
}

// ---------- One-field voice corrections ----------
// "kadaisi number 8 illa 9" / "கடைசி எண் 8 இல்ல 9" / "last digit is 9 not 8" -> replace last digit.
// "amount 48500" -> new amount. A long sentence is a story, never a correction.
export function parseCorrection(text) {
  const t = wordsToDigits(text).toLowerCase().trim();
  const words = t.split(/\s+/).length;
  if (words <= 16 && /(kadaisi|கடைசி|last|aakhri|aakhiri|आखिरी|आखरी)/.test(t)) {
    const field = /\butr\b|\bref|யூடிஆர்|यूटीआर/.test(t) ? 'utr' : /phone|mobile|போன்|फोन|मोबाइल/.test(t) ? 'phone' : null;
    const make = (from, to) => ({ kind: 'last_digit', from, to, ...(field ? { field } : {}) });
    let m;
    // Tamil and Hindi order: wrong digit first ("8 illa 9" = not 8, but 9).
    if ((m = t.match(/(?<!\d)(\d)\s*,?\s*(?:illai|illa|இல்லை|இல்ல|alla|அல்ல|nahin|nahi|नहीं)\s*,?\s*(\d)(?!\d)/))) return make(m[1], m[2]);
    // English "9 not 8": right digit first.
    if ((m = t.match(/(?<!\d)(\d)\s*,?\s*not\s+(\d)(?!\d)/))) return make(m[2], m[1]);
    // English "not 8, it is 9".
    if ((m = t.match(/\bnot\s+(\d)(?!\d)\D*?(\d)(?!\d)/))) return make(m[1], m[2]);
  }
  const named = /(amount|thogai|தொகை|panam|பணம்|paise|पैसे|रकम)/.test(t);
  const cue = /^(amount|thogai|தொகை)/.test(t) || /(illa|இல்ல|nahi|नहीं|correct|wrong|maathu|மாற்று|\bnot\b)/.test(t);
  const saidNo = /^(no|illa|illai|இல்லை|இல்ல|nahi|nahin|नहीं)(?![a-z])/.test(t);
  if (words <= 10 && ((named && cue) || saidNo)) {
    const a = spokenAmounts(t);
    if (!a.length) return null;
    // "50000 not 48000" means the first one; "not 48000, 50000" and "48000 illa 50000" the last.
    const notAt = t.search(/\bnot\b/);
    const first = notAt > t.search(/\d/);
    return { kind: 'amount', to: a[first && a.length > 1 ? 0 : a.length - 1] };
  }
  return null;
}

// Speak long numbers slowly in small groups: 432188901128 -> "4321 · 8890 · 1128".
export function chunkDigits(s, size = 4) {
  const d = String(s || '').replace(/\D/g, '');
  const parts = [];
  for (let i = 0; i < d.length; i += size) parts.push(d.slice(i, i + size));
  return parts;
}
