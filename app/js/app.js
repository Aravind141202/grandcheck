// Screens and conversation flow. All decisions come from rules.js, clocks.js and kit.js.
// Text from SMS, links or speech is only ever shown with textContent, never as HTML.
import { maskSecrets, wordsToDigits, parseCorrection, chunkDigits, parseBankSms } from './parse.js';
import {
  newCase, log, applySms, addPayment, applyStory, applyCorrection, missingFields, understood,
  goldenHour, buildPacket, readyFields, payments, totalAmount, earliestPayment, checkMessage,
  parseMismatchAnswer, answerMismatch, amountPending, amountUnconfirmed,
} from './rules.js';
import { safetyFlags, ADVICE } from './safety.js';
import { bankDeadline, firAlert, compensation } from './clocks.js';
import { inr, copilotCards, bankNotice, mailtoLink, familyMessage, whatsappLink, EVIDENCE, EVIDENCE_TA, SECOND_SCAM } from './kit.js';
import { demoSms, demoSecondSms, VOICE, FAKE_MESSAGE } from './demo.js';
import { listen, stopListening, speak, canListen, hasVoiceFor } from './voice.js';

const $ = s => document.querySelector(s);
const CASE_KEY = 'grandcheck.case', TRUST_KEY = 'grandcheck.trusted', LANG_KEY = 'grandcheck.lang', UI_KEY = 'grandcheck.ui';
const WORD_KEY = 'grandcheck.codeword', PHONE_KEY = 'grandcheck.familyphone';

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...kids.filter(Boolean));
  return node;
}
// A Tamil/English pair: both are on the page, and the screen language decides which one shows.
const bi = (ta, en) => [el('span', { lang: 'ta', class: 'ui-ta', text: ta }), el('small', { class: 'ui-en', text: en })];
const tamilScreen = () => document.documentElement.dataset.ui === 'ta';
const T = (ta, en) => (tamilScreen() ? ta : en); // one line in the screen language
const langOf = s => (/[\u0B80-\u0BFF]/.test(s) ? 'ta' : /[\u0900-\u097F]/.test(s) ? 'hi' : 'en');
function goToCall() { const call = $('a.huge.call'); call.focus({ preventScroll: true }); call.scrollIntoView({ block: 'center' }); }

// ---------- State (kept only in this browser, so a phone call cannot wipe it) ----------
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: keep going */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
function loadCase() {
  try {
    const saved = JSON.parse(store.get(CASE_KEY));
    if (!saved) return newCase();
    const revive = d => (d ? new Date(d) : null);
    return { ...newCase(), ...saved, when: revive(saved.when), extra: (saved.extra || []).map(p => ({ ...p, when: revive(p.when) })) };
  } catch { return newCase(); }
}
let c = loadCase();
const evidenceDone = new Set();

// ---------- Speaking ----------
// Replies follow the screen language. Tamil needs a Tamil voice in this browser; otherwise the English
// line is spoken, so it is never silent or garbled.
async function say(line) {
  const bar = $('#say');
  bar.hidden = false;
  bar.replaceChildren(...bi(line.ta, line.en));
  const wantTa = tamilScreen();
  const ta = wantTa && hasVoiceFor('ta-IN');
  const badge = $('#voiceBadge');
  badge.hidden = !(wantTa && !ta);
  badge.replaceChildren(...bi('இந்தக் கருவியில் தமிழ்க் குரல் இல்லை. திரையில் உள்ளதைப் படியுங்கள்.', 'Tamil voice is not installed, so replies are spoken in English.'));
  await speak(ta ? line.ta : line.en, ta ? 'ta-IN' : 'en-IN');
}

function toast(...parts) {
  const t = $('#toast');
  t.replaceChildren(...parts); t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, t.innerText.length < 40 ? 3000 : 6000);
}
// An old message never sits over the next thing she taps (this runs before the tapped button's own action).
document.addEventListener('click', () => { $('#toast').hidden = true; }, true);

async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const area = el('textarea', {}); area.value = text; document.body.append(area);
    area.select(); document.execCommand('copy'); area.remove();
  }
  toast(T('நகலெடுக்கப்பட்டது ✓', 'Copied ✓'));
}

async function hear(onInterim) {
  if (!canListen) { toast(T('குரலுக்கு Chrome அல்லது Edge தேவை. தட்டச்சு செய்யலாம்.', 'Voice needs Chrome or Edge. You can type instead.')); return ''; }
  try {
    const text = await listen({ lang: $('#lang').value, onInterim: t => onInterim(maskSecrets(t)) });
    if (!text) await say({ ta: 'தயவுசெய்து மீண்டும் ஒருமுறை சொல்லுங்கள்.', en: 'Please say that again.' });
    return text;
  } catch (err) {
    const why = err.message === 'not-allowed' ? T('மைக் அனுமதி அணைக்கப்பட்டுள்ளது.', 'Microphone permission is off.')
      : err.message === 'network' ? T('குரலுக்கு இணையம் தேவை.', 'Voice needs internet.') : T('மைக் வேலை செய்யவில்லை.', 'The microphone did not work.');
    toast(`${why} ${T('தட்டச்சு செய்யலாம்.', 'You can type instead.')}`);
    return '';
  }
}

// ---------- Conversation ----------
const QUESTIONS = {
  amount: { ta: 'எவ்வளவு பணம் போனது?', en: 'How much money went?' },
  utr: { ta: 'SMS-ல் 12 இலக்க எண் இருந்தால் சொல்லுங்கள். இல்லாவிட்டால் பரவாயில்லை, 1930-க்கு அழையுங்கள்.', en: 'If the SMS has a 12-digit reference number, say it. If not, that is fine: call 1930.' },
  bank: { ta: 'எந்த வங்கி?', en: 'Which bank?' },
  when: { ta: 'எத்தனை மணிக்கு பணம் போனது?', en: 'What time did the money go?' },
  scam: { ta: 'அவர்கள் உங்களிடம் என்ன சொன்னார்கள்?', en: 'What did they tell you?' },
};
// The UTR is asked last: without the SMS she may not have it, and it must not block the rest.
const askOrder = () => { const m = missingFields(c); return [...m.filter(f => f !== 'utr'), ...m.filter(f => f === 'utr')]; };
function nextPrompt() {
  const [first] = askOrder();
  return first ? QUESTIONS[first] : { ta: 'விவரங்கள் தயார். 1930 அழைப்பு உதவியைத் திறக்கவும்.', en: 'Details are ready. Open the 1930 call co-pilot.' };
}
const join = (...lines) => ({ ta: lines.map(l => l.ta).join(' '), en: lines.map(l => l.en).join(' ') });

function correctionReply(r) {
  if (r.ok && r.field === 'amount') return { ta: `சரி, தொகை ${c.amount} ரூபாய்.`, en: `OK, the amount is ${c.amount} rupees.` };
  if (r.ok) {
    const digits = chunkDigits(r.value, 5).map(g => g.split('').join(' ')).join(', ');
    return r.field === 'phone'
      ? { ta: `சரி, திருத்திவிட்டேன். மோசடிக்காரரின் எண் ${digits}.`, en: `Corrected. The scammer's number is ${digits}.` }
      : { ta: `சரி, திருத்திவிட்டேன். UTR ${digits}.`, en: `Corrected. The UTR is ${digits}.` };
  }
  if (r.reason === 'sms_amount_locked' || r.reason === 'sms_utr_locked') return { ta: 'வங்கி SMS-ல் உள்ளதையே வைத்துள்ளேன்.', en: 'I kept what the bank SMS says.' };
  if (r.reason === 'from_mismatch') return { ta: `கடைசி எண் ${r.last}. மாற்றவில்லை.`, en: `The last digit is ${r.last}. Nothing changed.` };
  return { ta: 'திருத்த எதுவும் இல்லை.', en: 'There is nothing to correct yet.' };
}

const mismatchQuestion = ({ spoken, sms }) => ({ ta: `நீங்கள் ${spoken} ரூபாய் என்றீர்கள். SMS-ல் ${sms} ரூபாய் உள்ளது. இது அதே பணமா, இன்னொரு பணமா, அல்லது உறுதியாகத் தெரியவில்லையா?`, en: `You said ${spoken} rupees. The SMS says ${sms} rupees. Is it the same payment, another payment, or are you not sure?` });
function mismatchReply(answer) {
  const { spoken, sms } = c.mismatch;
  if (answer === 'same') return { ta: `சரி. வங்கி SMS-ல் உள்ள ${sms} ரூபாயைப் பயன்படுத்துகிறேன்.`, en: `OK. I am using ${sms} rupees, from the bank SMS.` };
  if (answer === 'another') return { ta: `சரி. இரண்டு பணமாக வைத்துள்ளேன்: ${sms} ரூபாய், ${spoken} ரூபாய். அந்த SMS இருந்தால் சேர்க்கவும்.`, en: `OK. I kept two payments: ${sms} and ${spoken} rupees. If you have that SMS, add it.` };
  return { ta: `பரவாயில்லை. தொகை உறுதி செய்யப்படவில்லை என்று குறித்துள்ளேன். 1930-ல் அப்படியே சொல்லுங்கள்.`, en: `That is fine. I marked the amount as not confirmed. Tell 1930 that.` };
}
function giveAnswer(answer) {
  if (!answerMismatch(c, answer).ok) return;
  render();
  say(join(mismatchReply(answer), nextPrompt()));
}

// Which advice this case needs, from her words and the bank SMS.
function caseAdvice() {
  const f = safetyFlags([c.story, c.sms?.raw, ...(c.extra || []).map(p => p.raw)].filter(Boolean).join('. '));
  return [f.forwarding && 'forwarding', (f.installed || c.installed) && 'installed', f.autopay && 'autopay', f.pinTip && 'pinTip'].filter(Boolean);
}
function adviceCard(id) {
  const a = ADVICE[id];
  const phone = $('#familyPhone').value.replace(/[^\d+]/g, ''), word = $('#codeWord').value.trim();
  const family = id !== 'relative' ? [] : [
    phone.replace(/\D/g, '').length >= 10
      ? el('a', { class: 'btn big call', href: `tel:${phone}` }, ...bi('சேமித்த குடும்ப எண்ணை அழையுங்கள்', 'Call your family on the saved number'))
      : el('p', {}, ...bi('குடும்ப எண் இன்னும் சேமிக்கப்படவில்லை. உங்களுக்குத் தெரிந்த எண்ணில் அழையுங்கள்.', 'No family number saved yet. Call them on the number you already know.')),
    // Kept closed: the word must never be read out while the caller can hear.
    word ? el('details', {}, el('summary', {}, ...bi('சொல் மறந்துவிட்டதா? அழைப்பைத் துண்டித்த பிறகு பாருங்கள்', 'Forgot the word? Look after you hang up')), el('p', { class: 'code', text: word })) : null,
  ];
  return el('section', { class: `safety ${a.cls}`, 'data-card': id },
    el('h3', {}, ...bi(a.ta, a.en)),
    a.code ? el('strong', { class: 'code', text: a.code }) : null,
    a.steps.length ? el('ol', {}, ...a.steps.map(step => el('li', {}, ...bi(step.ta, step.en)))) : null,
    ...family);
}
const showCards = (box, ids) => $(box).replaceChildren(...ids.map(adviceCard));
const adviceLines = ids => ids.map(id => ADVICE[id]);

// Every utterance (spoken, simulated or typed) goes through here.
function handleUtterance(raw, source, subtitle = '', sample = false) {
  const text = maskSecrets(raw).trim();
  if (!text) return;
  openCase();
  if (!sample) c.demo = false;
  if (source === 'typed') c.typedTurns++; else c.voiceTurns++;
  $('#heard').lang = '';
  $('#heard').replaceChildren(
    el('span', { text: `“${text}”`, lang: langOf(text) }),
    subtitle ? el('small', { text: `English: ${subtitle}` }) : null,
  );
  const fix = parseCorrection(text);
  // While the amount question is open, a short "same / another / not sure" answers it.
  const answer = amountUnconfirmed(c) && fix?.kind !== 'last_digit' ? parseMismatchAnswer(text) : null;
  if (answer) { giveAnswer(answer); return; }
  let reply;
  if (fix) reply = correctionReply(applyCorrection(c, text));
  else {
    const before = c.mismatch, had = caseAdvice();
    applyStory(c, text);
    const parts = adviceLines(caseAdvice().filter(id => !had.includes(id)));
    if (c.amountSource === 'voice' && c.amount) parts.push({ ta: `தொகை ${c.amount} ரூபாய் என்று குறித்துள்ளேன்.`, en: `I noted ${c.amount} rupees.` });
    // The question comes alone, so she knows what to answer.
    reply = join(...parts, amountPending(c) && c.mismatch !== before ? mismatchQuestion(c.mismatch) : nextPrompt());
  }
  render();
  say(reply);
}

const tidy = text => maskSecrets(text).replace(/\s+/g, ' ').trim();

function useSms(text, extra = false, sample = false) {
  if (!text.trim()) { toast(T('முதலில் வங்கி SMS-ஐ ஒட்டுங்கள்.', 'Paste the bank SMS first.')); return; }
  if (parseBankSms(maskSecrets(text)).isCredit) { say({ ta: 'இது பணம் வந்த SMS. பணம் போன SMS-ஐ ஒட்டுங்கள்.', en: 'This SMS says money came in. Use the SMS that says money went out.' }); return; }
  openCase();
  if (!sample) c.demo = false;
  let reply;
  const had = caseAdvice();
  if (extra) {
    const r = addPayment(c, text);
    reply = r.ok ? { ta: `சேர்த்துவிட்டேன். மொத்தம் ${totalAmount(c)} ரூபாய்.`, en: `Added. The total is ${totalAmount(c)} rupees.` }
      : { ta: 'இந்த SMS சேர்க்கப்படவில்லை.', en: r.reason === 'duplicate' ? 'That payment is already in the list.' : 'I could not find an amount in that SMS.' };
  } else {
    applySms(c, text);
    reply = c.amount ? join({ ta: `SMS படித்தேன். ${c.amount} ரூபாய்.`, en: `I read the SMS: ${c.amount} rupees.` }, amountPending(c) ? mismatchQuestion(c.mismatch) : nextPrompt())
      : { ta: 'SMS-ல் தொகை தெரியவில்லை. எவ்வளவு பணம் போனது என்று சொல்லுங்கள்.', en: 'I found no amount in the SMS. Please tell me.' };
  }
  $('#smsBox').value = extra ? '' : maskSecrets(text);
  render();
  say(join(...adviceLines(caseAdvice().filter(id => !had.includes(id))), reply));
}

// A second SMS is never allowed to overwrite the case silently: she (or family) chooses.
function offerSms(text, shared = false) {
  // A shared SMS or link always asks when there is anything it could change.
  if (shared ? !hasData() : !c.sms) { useSms(text); return; }
  openCase();
  if (tidy(text) === c.sms?.raw) { toast(T('அந்த SMS ஏற்கனவே சேர்க்கப்பட்டுள்ளது.', 'That SMS is already in the case.')); return; }
  $('#choiceText').textContent = tidy(text);
  $('#choice').dataset.sms = maskSecrets(text);
  if (!$('#choice').open) $('#choice').showModal();
}

// ---------- Screens ----------
function openCase() {
  showTab('cheated');
  if (!c.started) { c.started = true; log(c, 'Case opened', 'pass', 'Golden hour help started'); }
  $('#startScreen').hidden = true; $('#onCall').hidden = true; $('#caseScreen').hidden = false;
}

function showTab(name) {
  const cheated = name === 'cheated';
  $('#panelCheated').hidden = !cheated; $('#panelReal').hidden = cheated;
  $('#tabCheated').setAttribute('aria-selected', String(cheated));
  $('#tabReal').setAttribute('aria-selected', String(!cheated));
}

function renderClocks() {
  const g = goldenHour(c);
  const one = $('#clock1'), t1 = $('#clock1Time'), x1 = $('#clock1Text');
  one.style.setProperty('--p', g.known ? Math.min(g.mins / 60, 1).toFixed(3) : '0'); // the golden-hour ring
  if (!g.known) { t1.textContent = '--'; x1.textContent = T('SMS-ஐச் சேர்க்கவும் அல்லது நேரத்தைச் சொல்லவும். காத்திருக்காமல் 1930-க்கு அழையுங்கள்.', 'Add the SMS or say the time. Call 1930 without waiting.'); one.className = 'clock'; }
  else {
    t1.textContent = g.mins < 180 ? `${g.mins} ${T('நிமிடம்', 'min')}` : g.mins < 2880 ? `${Math.floor(g.mins / 60)} ${T('மணி', 'hours')}` : `${Math.floor(g.mins / 1440)} ${T('நாள்', 'days')}`;
    x1.textContent = g.inside ? T('பணம் போனதிலிருந்து. இப்போதே 1930-க்கு அழையுங்கள்.', 'since the payment. Call 1930 now.') : T('பணம் போனதிலிருந்து. இன்றே 1930-க்கு அழையுங்கள்: பணத்தைக் கண்டறிய இன்னும் வாய்ப்பு உள்ளது.', 'since the payment. Still call 1930 today: money can still be traced.');
    one.className = `clock ${g.inside ? 'hot' : 'late'}`;
  }
  const d = bankDeadline(earliestPayment(c)?.when);
  $('#clock2Time').textContent = d ? T(`${d.date.toLocaleDateString('ta-IN', { day: 'numeric', month: 'short' })}க்குள்`, `by ${d.label}`) : '--';
  $('#clock2Text').textContent = d ? T(`வங்கிக்கு எழுத்தில் தெரிவியுங்கள். இன்றே செய்வது நல்லது.`, `Tell your bank in writing (${d.days}). Today is best.`) : T('பணம் போன தேதி தெரிந்ததும் தோன்றும்.', 'Appears once the payment date is known.');
}

function renderFacts() {
  const has = c.storyParts.length || c.sms;
  $('#factsCard').hidden = !has;
  if (!has) return;
  $('#understood').textContent = understood(c) || 'Nothing yet.';
  $('#understood').hidden = tamilScreen(); // an English summary; the list above says the same
  const count = payments(c).length;
  const rows = [
    [T('தொகை', 'Amount'), count ? `${inr(totalAmount(c))}${count > 1 ? T(` (${count} பணம்)`, ` in ${count} payments`) : ''}${amountUnconfirmed(c) ? T(' · உறுதி இல்லை', ' · not confirmed') : ''}` : ''],
    ['UTR', payments(c).map(p => p.utr).filter(Boolean).join(', ') || c.utr || ''],
    [T('வங்கி', 'Bank'), c.bank?.name || ''], [T('மோசடியாளர் எண்', 'Scammer phone'), c.suspectPhone || ''],
    [T('நேரம்', 'Time'), earliestPayment(c, true) ? new Date(earliestPayment(c, true).when).toLocaleString('en-IN') : ''],
    [T('மோசடி வகை', 'Scam type'), c.scam ? T(c.scam.ta, c.scam.label) : ''], // longest value, so it comes last
  ];
  $('#facts').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v || T('இன்னும் தேவை', 'still needed'), class: v ? '' : 'missing' })]));
}

// The open question: first the amount, if she said a different one; otherwise what is still missing.
function renderQuestions() {
  const pending = amountPending(c);
  // The three buttons stay, so a wrong tap can be changed. Voice answers only an open question.
  $('#mismatch').hidden = !c.mismatch;
  $('#answerMic').hidden = !amountUnconfirmed(c);
  if (c.mismatch) {
    const q = mismatchQuestion(c.mismatch);
    $('#mismatchText').replaceChildren(...bi(q.ta, q.en));
    document.querySelectorAll('[data-answer]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.answer === c.mismatch.answer)));
  }
  const m = askOrder();
  $('#ask').hidden = pending || !m.length || !(c.storyParts.length || c.sms);
  if (m.length) $('#ask').replaceChildren(el('strong', { text: T('அடுத்தது: ', 'Next: ') }), ...bi(QUESTIONS[m[0]].ta, QUESTIONS[m[0]].en));
}

function renderKit() {
  const show = !!(c.amount || c.storyParts.length);
  $('#kitCard').hidden = !show;
  $('#openPilotTop').hidden = !show || !copilotCards(c).length;
  if (!show) return;
  const notice = bankNotice(c);
  $('#notice').textContent = `Subject: ${notice.subject}\n\n${notice.body}`;
  $('#mailNotice').href = mailtoLink(notice);
  $('#bankSite').hidden = !c.bank?.site;
  if (c.bank?.site) $('#bankSite').href = c.bank.site;
  $('#familyBtn').href = whatsappLink(familyMessage(c));
  $('#ackBox').value = c.ack;
  const fir = firAlert(totalAmount(c));
  $('#firBox').hidden = !fir;
  if (fir) $('#firBox').textContent = T(`மொத்தம் ${inr(totalAmount(c))}. ₹1 லட்சம் அல்லது அதற்கு மேற்பட்ட புகார்கள் தானாக e-Zero FIR ஆகலாம். எந்த சைபர் காவல் நிலையம் என்று 1930-ல் கேட்டு, விரைவில் சென்று கையொப்பமிடுங்கள்.`, `Total is ${inr(totalAmount(c))}. Complaints of ₹1 lakh or more may be turned into an e-Zero FIR automatically. Ask 1930 which cyber police station to visit, and go soon to sign it.`);
  $('#compText').textContent = compensation(totalAmount(c), earliestPayment(c)?.when).text;
  $('#packetScreen').replaceChildren(...buildPacket(c).map(s => el('div', {},
    el('h4', { text: s.section }),
    ...s.fields.filter(f => f[1]).map(([k, v]) => el('div', { class: 'field' },
      el('span', {}, el('b', { text: `${k}: ` }), el('span', { text: v })),
      el('button', { type: 'button', text: T('நகலெடு', 'Copy'), 'aria-label': `Copy ${k}`, onclick: () => copy(v) }))),
  )));
}

// The score line shown as stat chips. Same words; the separators stay for screen readers.
function showScore(text) {
  $('#score').replaceChildren(...text.split(/( · | \+ )/).flatMap((part, i) => {
    if (i % 2) return [el('span', { class: 'sr', text: part })];
    const m = part.match(/^(.*?: )?(\d+(?: of \d+)?) (.+)$/);
    if (!m) return [el('span', { class: i ? 'chip wide' : 'plain', text: part })];
    return [m[1] ? el('span', { class: 'lead-in', text: m[1] }) : null,
      el('span', { class: 'chip' }, el('b', { text: m[2] }), ' ', el('span', { text: m[3] }))].filter(Boolean);
  }));
}

function renderTrace(items = c.trace) {
  const word = { pass: 'Passed', warn: 'Check', fail: 'Failed' };
  // Newest rule first, so it is visible without scrolling.
  $('#trace').replaceChildren(...[...items].reverse().map(r => el('li', { class: r.status },
    el('b', {}, el('span', { class: 'mark', text: word[r.status] }), el('span', { class: 'sr', text: ': ' }), r.rule),
    el('span', { text: r.detail }), r.t ? el('time', { text: r.t }) : null)));
  showScore(c.started
    ? `${c.voiceTurns} voice turns · ${c.typedTurns} typed · ${readyFields(c)} complaint fields ready${c.amount ? ' + bank notice' : ''}`
    : 'Start a case to see how voice fills the form.');
}

// Marks the finished steps in the 1-2-3 progress line.
function renderSteps() {
  const kit = !$('#kitCard').hidden;
  $('#stepSms').classList.toggle('done', !!c.sms);
  $('#stepTell').classList.toggle('done', !!c.storyParts.length);
  $('#stepKit').classList.toggle('done', kit);
  if (!kit) $('#firBox').hidden = true; // the FIR note sits with the key facts, but belongs to the kit
}

function renderEvidence() {
  const count = $('#evidenceCount');
  count.textContent = T(`${EVIDENCE.length}-ல் ${evidenceDone.size} வைத்துள்ளீர்கள்`, `${evidenceDone.size} of ${EVIDENCE.length} kept`);
  count.style.setProperty('--p', String(evidenceDone.size / EVIDENCE.length));
}

function render() {
  renderClocks(); renderFacts(); renderQuestions(); renderKit(); renderTrace(); renderSteps(); renderEvidence();
  showCards('#caseCards', caseAdvice());
  store.set(CASE_KEY, JSON.stringify(c));
}

function buildPrint() {
  const d = bankDeadline(earliestPayment(c)?.when);
  $('#printArea').replaceChildren(
    el('h1', { text: 'Cyber fraud complaint packet' }),
    el('p', { text: `Prepared ${new Date().toLocaleString('en-IN')} with GrandCheck. Not yet filed. Call 1930 and file at cybercrime.gov.in.` }),
    ...buildPacket(c).flatMap(s => [el('h2', { text: s.section }), el('table', {}, ...s.fields.map(([k, v]) => el('tr', {}, el('th', { text: k }), el('td', { text: v || '' }))))]),
    el('h2', { text: 'Next steps' }),
    el('p', { text: d ? `Tell the bank in writing by ${d.label}. ${d.rule}.` : 'Tell the bank in writing today.' }),
    el('p', { text: SECOND_SCAM.en }),
    el('h2', { text: 'Evidence' }),
    el('ul', {}, ...EVIDENCE.map(e => el('li', { text: `${evidenceDone.has(e) ? '☑' : '☐'} ${e}` }))),
    el('p', { text: 'RBI Ombudsman (after 30 days without a satisfactory reply): cms.rbi.org.in' }),
  );
}

// ---------- 1930 co-pilot ----------
let cards = [], at = 0;
// Digit groups get one tile each, so they can be read out a group at a time.
function bigLine(text) {
  return el('p', { class: /^[₹\d,. ·]+$/.test(text) ? '' : 'words' }, ...text.split(' · ').flatMap((group, i) =>
    [i ? el('span', { class: 'sep', text: ' · ' }) : null, el('span', { class: 'grp', text: group })]));
}
function showCard() {
  const card = cards[at];
  $('#pilotCount').textContent = T(`விவரம் ${at + 1} / ${cards.length}`, `Detail ${at + 1} of ${cards.length}`);
  $('#pilot').style.setProperty('--p', String((at + 1) / cards.length)); // progress bar
  $('#pilotTitle').replaceChildren(...bi(card.ta, card.en));
  $('#pilotBig').replaceChildren(...card.lines.map(bigLine));
  $('#pilotBack').disabled = at === 0;
  $('#pilotNext').disabled = at === cards.length - 1;
}
function openPilot() {
  cards = copilotCards(c);
  if (!cards.length) { toast(T('முதலில் SMS-ஐச் சேர்க்கவும் அல்லது நடந்ததைச் சொல்லவும்.', 'Add the SMS or tell what happened first.')); return; }
  at = 0; showCard();
  if (!$('#pilot').open) $('#pilot').showModal();
  log(c, '1930 co-pilot opened', 'pass', `${cards.length} details, one per screen`);
  render();
}
function readCard() { const l = cards[at].say; say(l); }

// ---------- Tab 2 ----------
const trusted = () => $('#trustBox').value.split('\n').map(s => s.trim()).filter(Boolean);
const VERDICTS = {
  HIGH_RISK: { cls: 'alert', ta: 'ஆபத்து! பணம் அனுப்பாதீர்கள். லிங்க்கைத் தொடாதீர்கள். OTP, PIN எதையும் சொல்லாதீர்கள்.', en: 'High risk. Do not pay, do not tap any link, do not share any code.' },
  WARNING: { cls: 'warn', ta: 'எச்சரிக்கை அறிகுறிகள் உள்ளன. எதுவும் செய்வதற்கு முன் குடும்பத்தினரிடம் கேளுங்கள்.', en: 'Warning signs. Ask family before you act.' },
  // The rules know only some tricks, so this is never worded as "safe".
  NO_SIGNS: { cls: 'info', ta: 'எனக்குத் தெரிந்த மோசடி அறிகுறி எதுவும் இல்லை. அதனால் இது பாதுகாப்பானது என்று அர்த்தமில்லை. OTP, PIN சொல்லாதீர்கள். பணம் கேட்டால் முதலில் குடும்பத்தினரிடம் கேளுங்கள்.', en: 'No scam signs found, but that does not prove it is safe. Never share a code. If money is asked for, ask family first.' },
  VERIFIED: { cls: 'info', ta: 'அனுப்புநர் உங்கள் குடும்பப் பட்டியலில் உள்ளார். பெயரைப் போலியாகக் காட்ட முடியும். OTP யாரிடமும் சொல்லாதீர்கள்.', en: 'The sender is on your family list. Names can be faked, so never share a code.' },
};
let checked = null; // the last message check, so it can be redrawn when the screen language changes
let installedAsked = false;
function checkCards(r) {
  const f = r.flags;
  return [f.forwarding && 'forwarding', (f.installed || installedAsked) && 'installed', f.relative && 'relative', f.autopay && 'autopay', f.pinTip && 'pinTip'].filter(Boolean);
}
function drawVerdict() {
  if (!checked) { showCards('#realCards', installedAsked ? ['installed'] : []); return; }
  const { r, text, sender } = checked;
  const V = VERDICTS[r.verdict];
  const ask = whatsappLink(`Please check this message before I act. From: ${sender || 'unknown'}. "${text}"`);
  $('#verdict').hidden = false;
  $('#verdict').className = V.cls;
  $('#verdict').replaceChildren(
    el('p', { class: 'shout' }, ...bi(V.ta, V.en)),
    el('div', { class: 'row' },
      el('a', { class: 'btn big', href: ask, target: '_blank', rel: 'noopener noreferrer', text: T('குடும்பத்தினரிடம் கேள்', 'Ask family') }),
      r.verdict === 'HIGH_RISK' ? el('a', { class: 'btn big', href: 'https://sancharsaathi.gov.in/sfc', target: '_blank', rel: 'noopener noreferrer', text: T('Chakshu-வில் புகார் செய்', 'Report on Chakshu') }) : null,
      el('button', { type: 'button', class: 'big danger', text: T('ஏற்கனவே பணம் அனுப்பிவிட்டேன் →', 'I already paid → Golden Hour'), onclick: () => { openCase(); render(); say(nextPrompt()); goToCall(); } })),
  );
  showCards('#realCards', checkCards(r));
}
function runCheck() {
  const text = maskSecrets($('#msgBox').value);
  if (!text.trim()) { toast(T('முதலில் செய்தியை ஒட்டுங்கள் அல்லது பேசுங்கள்.', 'Paste or speak the message first.')); return; }
  const sender = $('#senderBox').value;
  checked = { r: checkMessage(text, sender, trusted()), text, sender };
  installedAsked = false;
  drawVerdict();
  renderTrace(checked.r.trace);
  showScore(`Message check: ${checked.r.trace.filter(t => t.status === 'fail').length} of ${checked.r.trace.length} warning signs`);
  say(join(VERDICTS[checked.r.verdict], ...adviceLines(checkCards(checked.r))));
  $('#verdict').scrollIntoView({ block: 'nearest' });
}
// "I installed a file from WhatsApp", from either tab.
function showInstalled(inCase) {
  if (inCase) { c.installed = true; log(c, 'She installed a file from WhatsApp', 'warn', 'Showing the safety steps'); render(); }
  else { installedAsked = true; drawVerdict(); }
  document.querySelector(`${inCase ? '#caseCards' : '#realCards'} [data-card="installed"]`)?.scrollIntoView({ block: 'nearest' });
  say(ADVICE.installed);
}

// ---------- Judge demo bar ----------
function echo(demo) { const p = $('#demoEcho'); p.hidden = false; p.textContent = `Simulated voice: “${demo.text}” (English: ${demo.en})`; }
const hasData = () => !!(c.sms || c.storyParts.length || c.ack);
// Sample data never lands on top of a real case without asking.
function sampleOk() {
  if (hasData() && !c.demo) {
    if (!window.confirm('This clears your current case and loads sample data. Continue?')) return false;
    resetCase();
  }
  c.demo = true;
  return true;
}
// Starting the sample again throws away the steps already done, so ask first.
function freshSample() {
  if (!sampleOk()) return false;
  if (!hasData()) return true;
  if ((c.storyParts.length || c.ack || c.extra.length) && !window.confirm('This starts the sample case again. Continue?')) return false;
  resetCase(); c.demo = true;
  return true;
}
function sampleVoice(v) { if (!sampleOk()) return; echo(v); handleUtterance(v.text, 'voice', v.en, true); }
const DEMO = {
  sms: () => { if (freshSample()) useSms(demoSms(Date.now()), false, true); },
  tamil: () => sampleVoice(VOICE.tamil),
  fix: () => sampleVoice(VOICE.fix),
  hindi: () => { if (!freshSample()) return; useSms(demoSms(Date.now()), false, true); sampleVoice(VOICE.hindi); },
  copilot: () => { openCase(); openPilot(); },
  notice: () => { openCase(); render(); if ($('#kitCard').hidden) toast(T('முதலில் படி 1 அல்லது 2-ஐச் செய்யுங்கள்.', 'Do step 1 or 2 first.')); else { copy($('#notice').textContent); $('#notice').scrollIntoView({ block: 'center' }); } },
  second: () => { if (!sampleOk()) return; if (!c.sms) useSms(demoSms(Date.now()), false, true); useSms(demoSecondSms(Date.now()), true, true); },
  real: () => { showTab('real'); $('#msgBox').value = FAKE_MESSAGE.text; $('#senderBox').value = FAKE_MESSAGE.sender; runCheck(); },
  reset: () => { if (hasData() && !c.demo && !window.confirm('Delete this case from the phone?')) return; resetCase(); toast(T('அழிக்கப்பட்டது.', 'Cleared.')); },
};

function resetCase() {
  stopListening();
  c = newCase(); evidenceDone.clear(); store.del(CASE_KEY); checked = null; installedAsked = false;
  if ($('#choice').open) $('#choice').close();
  for (const id of ['#smsBox', '#typeBox', '#msgBox', '#senderBox']) $(id).value = '';
  for (const id of ['#caseScreen', '#onCall', '#hangUp', '#say', '#demoEcho', '#verdict']) $(id).hidden = true;
  $('#heard').replaceChildren(); $('#realCards').replaceChildren(); $('#startScreen').hidden = false;
  document.querySelectorAll('#evidence input').forEach(i => { i.checked = false; });
  showTab('cheated'); render(); store.del(CASE_KEY);
}

// ---------- Wiring ----------
function on(id, fn) { $(id).addEventListener('click', fn); }

async function micInto(button, handle, show = t => { $('#heard').textContent = t; $('#heard').lang = langOf(t); }) {
  if (button.classList.contains('listening')) { stopListening(); return; }
  speechSynthesis?.cancel();
  button.classList.add('listening');
  const label = button.querySelector('small') || button;
  const main = label !== button && button.querySelector('span[lang="ta"]');
  const old = label.textContent, oldMain = main && main.textContent;
  label.textContent = main ? 'Listening… tap again to stop' : T('கேட்கிறேன்… நிறுத்த மீண்டும் தொடுங்கள்', 'Listening… tap again to stop');
  if (main) main.textContent = 'கேட்கிறேன்… நிறுத்த மீண்டும் தொடுங்கள்';
  const text = await hear(show);
  button.classList.remove('listening'); label.textContent = old;
  if (main) main.textContent = oldMain;
  if (text) handle(text);
}

function saveAck(value) {
  const digits = wordsToDigits(value).replace(/\D/g, '');
  if (digits.length < 8) { toast(T('அந்த எண் மிகச் சிறியதாக உள்ளது.', 'That number looks too short.')); return; }
  c.ack = digits;
  log(c, 'Acknowledgement number saved', 'pass', digits);
  render();
  say({ ta: 'எண் சேமிக்கப்பட்டது. cybercrime.gov.in-ல் புகாரைப் பூர்த்தி செய்யுங்கள்.', en: 'Saved. Now complete your complaint at cybercrime.gov.in.' });
}

on('#startBtn', () => { $('#startScreen').hidden = true; $('#onCall').hidden = false; $('#onCallYes').focus(); say({ ta: 'இது உங்கள் தவறு இல்லை. படிப்படியாக உதவுகிறேன். அவர்கள் இன்னும் லைனில் இருக்கிறார்களா?', en: 'It is not your fault. I will help you step by step. Are they still talking to you?' }); });
on('#onCallYes', () => { $('#hangUp').hidden = false; $('#hungUp').focus({ preventScroll: true }); $('#hangUp').scrollIntoView({ block: 'nearest' }); say({ ta: 'இப்போதே போனைத் துண்டியுங்கள். காவல்துறை வீடியோ காலில் கைது செய்யாது.', en: 'Hang up now. Police never arrest anyone on a video call.' }); });
for (const id of ['#onCallNo', '#hungUp']) on(id, () => { openCase(); render(); say({ ta: 'பயப்படாதீர்கள். முதலில் 1930-க்கு அழையுங்கள். பிறகு வங்கி SMS-ஐ இங்கே பேஸ்ட் செய்யுங்கள், அல்லது நடந்ததைச் சொல்லுங்கள்.', en: 'Do not worry. Call 1930 first. Then paste the bank SMS, or tell me what happened.' }); goToCall(); });
on('#useSms', () => offerSms($('#smsBox').value));
on('#addSms', () => { const text = $('#smsBox').value; if (!c.sms) useSms(text); else if (!text.trim() || tidy(text) === c.sms.raw) { $('#smsBox').value = ''; $('#smsBox').focus(); toast(T('அடுத்த SMS-ஐ ஒட்டி, மீண்டும் தொடுங்கள்.', 'Paste the next SMS, then tap again.')); } else useSms(text, true); });
const choose = extra => { const text = $('#choice').dataset.sms; $('#choice').close(); useSms(text, extra); };
on('#choiceAdd', () => choose(true));
on('#choiceReplace', () => choose(false));
on('#choiceNew', () => { const text = $('#choice').dataset.sms; resetCase(); useSms(text); });
on('#choiceCancel', () => $('#choice').close());
on('#noSms', () => micInto($('#micBtn'), t => handleUtterance(t, 'voice')));
on('#micBtn', () => micInto($('#micBtn'), t => handleUtterance(t, 'voice')));
on('#typeBtn', () => { handleUtterance($('#typeBox').value, 'typed'); $('#typeBox').value = ''; });
on('#openPilot', openPilot);
on('#openPilotTop', openPilot);
on('#pilotNext', () => { at = Math.min(at + 1, cards.length - 1); showCard(); readCard(); if ($('#pilotNext').disabled) $('#pilotClose').focus(); });
on('#pilotBack', () => { at = Math.max(at - 1, 0); showCard(); readCard(); if ($('#pilotBack').disabled) $('#pilotNext').focus(); });
on('#pilotRead', readCard);
on('#pilotClose', () => $('#pilot').close());
on('#copyNotice', () => { copy($('#notice').textContent); log(c, 'Bank notice copied', 'pass', new Date().toLocaleString('en-IN')); renderTrace(); });
on('#ackSave', () => saveAck($('#ackBox').value));
on('#ackMic', () => micInto($('#ackMic'), saveAck));
on('#printBtn', () => { buildPrint(); window.print(); });
on('#checkBtn', runCheck);
// Speaking about a call has no sender, so an old sender name must not vouch for it.
on('#msgMic', () => micInto($('#msgMic'), t => { $('#msgBox').value = maskSecrets(t); $('#senderBox').value = ''; runCheck(); }, t => { $('#msgBox').value = t; }));
on('#answerMic', () => micInto($('#answerMic'), t => handleUtterance(t, 'voice')));
document.querySelectorAll('[data-answer]').forEach(b => b.addEventListener('click', () => giveAnswer(b.dataset.answer)));
document.querySelectorAll('[data-installed]').forEach(b => b.addEventListener('click', () => showInstalled(!!b.closest('#panelCheated'))));
on('#tabCheated', () => { showTab('cheated'); renderTrace(); });
on('#tabReal', () => showTab('real'));
document.querySelectorAll('[data-demo]').forEach(b => b.addEventListener('click', () => DEMO[b.dataset.demo]()));
// Scrolling only. After a demo button, phones keep the pressed button where it was (the demo bar sits
// below the app); wider screens go to where the clocks and key facts are.
document.querySelectorAll('[data-demo]').forEach(b => {
  let was = 0;
  b.addEventListener('click', () => { was = b.getBoundingClientRect().top; }, true);
  b.addEventListener('click', () => {
    if (matchMedia('(max-width: 40rem)').matches) scrollBy(0, b.getBoundingClientRect().top - Math.max(was, $('#say').offsetHeight + 8));
    else if (['sms', 'tamil', 'fix', 'second', 'hindi', 'reset'].includes(b.dataset.demo)) {
      // On a wide screen the page top already shows them; otherwise skip past the demo toolbar.
      scrollTo(0, matchMedia('(min-width: 75rem)').matches ? 0 : $('.tabs').offsetTop + $('.tabs').offsetHeight);
    }
  });
});

$('#evidence').append(...EVIDENCE.map(text => {
  const box = el('input', { type: 'checkbox', onchange: e => { e.target.checked ? evidenceDone.add(text) : evidenceDone.delete(text); renderEvidence(); } });
  return el('li', {}, el('label', {}, box, el('span', { text, 'data-ta': EVIDENCE_TA[EVIDENCE.indexOf(text)] })));
}));
$('#secondScam').replaceChildren(el('p', {}, ...bi(SECOND_SCAM.ta, SECOND_SCAM.en)));
for (const [id, key] of [['#trustBox', TRUST_KEY], ['#codeWord', WORD_KEY], ['#familyPhone', PHONE_KEY]]) {
  $(id).value = store.get(key) ?? '';
  $(id).addEventListener('input', () => { store.set(key, $(id).value); if (id !== '#trustBox') drawVerdict(); });
}
// Screen language: English unless Tamil was chosen. Switching also sets the speech language, which
// can still be changed at the bottom of the page (Hindi too).
function showUi(ui) {
  document.documentElement.dataset.ui = ui;
  document.documentElement.lang = ui;
  document.querySelectorAll('[data-ui-set]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.uiSet === ui)));
  document.querySelectorAll('[data-ta]').forEach(n => {
    n.dataset.en ??= n.textContent;
    n.textContent = ui === 'ta' ? n.dataset.ta : n.dataset.en;
  });
}
const speechFor = ui => (ui === 'ta' ? 'ta-IN' : 'en-IN');
showUi(store.get(UI_KEY) === 'ta' ? 'ta' : 'en');
$('#lang').value = store.get(LANG_KEY) || speechFor(document.documentElement.dataset.ui);
$('#lang').addEventListener('change', () => store.set(LANG_KEY, $('#lang').value));
document.querySelectorAll('[data-ui-set]').forEach(b => b.addEventListener('click', () => {
  const ui = b.dataset.uiSet;
  showUi(ui); store.set(UI_KEY, ui);
  $('#lang').value = speechFor(ui); store.set(LANG_KEY, speechFor(ui));
  if (canListen) $('#voiceBadge').hidden = true; // the Tamil-voice note returns with the next Tamil reply
  render(); drawVerdict();
}));
if (!canListen) { const b = $('#voiceBadge'); b.hidden = false; b.textContent = 'Voice needs Chrome or Edge. You can type instead; everything else works.'; }

// On a phone the big red button must be on the first screen, so the judge bar moves below.
if (matchMedia('(max-width: 40rem)').matches) $('main').after($('.judge'));

// Smaller screens: the slim Call 1930 bar shows only while the big call button is out of view.
if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => $('#callBar').classList.toggle('away', e.isIntersecting)).observe($('a.huge.call'));
else $('#callBar').classList.remove('away');
// Narrow screens: once she scrolls on, the reply stops sticking (see style.css). A new reply sticks again.
for (const type of ['touchmove', 'wheel']) addEventListener(type, () => $('#say').classList.add('rest'), { passive: true });
new MutationObserver(() => $('#say').classList.remove('rest')).observe($('#say'), { childList: true });
// The side panel sits below the reply bar, however tall that bar is.
if ('ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--say-h', `${$('#say').offsetHeight}px`)).observe($('#say'));

if (c.started) openCase();
render();
setInterval(renderClocks, 15000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// A bank SMS shared from the phone arrives after "#", which browsers never send to a server.
function takeShared() {
  const shared = new URLSearchParams(location.hash.slice(1)).get('sms');
  if (!shared) return;
  history.replaceState(null, '', location.pathname);
  offerSms(shared.slice(0, 1000), true);
}
window.addEventListener('hashchange', takeShared);
takeShared();
