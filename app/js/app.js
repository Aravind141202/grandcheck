// Screens and conversation flow. All decisions come from rules.js, clocks.js and kit.js.
// Text from SMS, links or speech is only ever shown with textContent, never as HTML.
import { maskSecrets, wordsToDigits, parseCorrection, chunkDigits, parseBankSms, classifyStory, spokenAmounts } from './parse.js';
import {
  newCase, log, applySms, addPayment, applyStory, applyCorrection, missingFields,
  goldenHour, buildPacket, readyFields, payments, totalAmount, earliestPayment, checkMessage,
  parseMismatchAnswer, answerMismatch, amountPending, amountUnconfirmed,
} from './rules.js';
import { safetyFlags, ADVICE } from './safety.js';
import { bankDeadline, firAlert, compensation } from './clocks.js';
import { inr, copilotCards, bankNotice, mailtoLink, familyMessage, whatsappLink, EVIDENCE, EVIDENCE_TA, SECOND_SCAM } from './kit.js';
import { explainMessage, AI_WHY } from './explain.js';
import { aiReady, understand } from './ai.js';
import { command, yesNo } from './commands.js';
import { openProbe, answerProbe, secondHearing, DONE_LINE } from './guided.js';
import { progress, whatsLeft, asksWhatsLeft } from './progress.js';
import { demoSms, demoSecondSms, VOICE, FAKE_MESSAGE } from './demo.js';
import { listen, stopListening, otherReadings, speak, stopSpeaking, canListen, canSpeak, voiceReady, onVoicesChanged, micProblem } from './voice.js';

const $ = s => document.querySelector(s);
const CASE_KEY = 'grandcheck.case', TRUST_KEY = 'grandcheck.trusted', LANG_KEY = 'grandcheck.lang', UI_KEY = 'grandcheck.ui';
const WORD_KEY = 'grandcheck.codeword', PHONE_KEY = 'grandcheck.familyphone', SIZE_KEY = 'grandcheck.text';
const AI_KEY = 'grandcheck.ai', FREE_KEY = 'grandcheck.handsfree';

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

// ---------- Speaking ----------
// Replies follow the screen language. Tamil needs a Tamil voice in this browser; otherwise the English
// line is spoken, so it is never silent or garbled.
let sayCount = 0;
let lastLine = null; // what "say that again" repeats
async function say(line) {
  if (document.querySelector('.listening')) dropMic();
  sayCount += 1;
  lastLine = line;
  const bar = $('#say');
  bar.hidden = false;
  bar.replaceChildren(...bi(line.ta, line.en));
  const wantTa = tamilScreen();
  const badge = $('#voiceBadge');
  badge.hidden = true;
  // Which voice to use is decided only once the browser's voice list has loaded.
  await speak(wantTa ? 'ta-IN' : 'en-IN', found => {
    const ta = wantTa && found;
    badge.hidden = !(wantTa && !ta);
    badge.replaceChildren(...bi('இந்தக் கருவியில் தமிழ்க் குரல் இல்லை. திரையில் உள்ளதைப் படியுங்கள்.', 'Tamil voice is not installed, so replies are spoken in English.'));
    return { text: ta ? line.ta : line.en, lang: ta ? 'ta-IN' : 'en-IN' };
  });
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

// When the microphone cannot be used, `typeInstead` moves her to another way in and says which.
async function hear(onInterim, typeInstead, dropped = () => false, silent = () => false) {
  const failed = code => { say(join(micProblem(code), typeInstead())); return ''; };
  if (!canListen) return failed('no_speech_recognition');
  if (navigator.onLine === false) return failed('network');
  try {
    const text = await listen({ lang: $('#lang').value, onInterim: t => onInterim(maskSecrets(t)) });
    if (dropped()) return ''; // she tapped a button instead, so what the mic caught is ignored
    if (!text && !silent()) {
      const asked = lastLine, done = say({ ta: 'தயவுசெய்து மீண்டும் ஒருமுறை சொல்லுங்கள்.', en: 'Please say that again.' });
      lastLine = asked; // "repeat" still repeats the question
      await done;
    }
    return text;
  } catch (err) { return dropped() ? '' : failed(err.message); }
}
// A tap on an answer button ends any listening, so the mic cannot hear the app's own reply.
let micTurn = 0;
function dropMic() { micTurn += 1; stopListening(); }

// ---------- Conversation ----------
const QUESTIONS = {
  amount: { ta: 'எவ்வளவு பணம் போனது?', en: 'How much money went?' },
  utr: { ta: 'SMS-ல் 12 இலக்க எண் இருந்தால் சொல்லுங்கள். இல்லாவிட்டால் பரவாயில்லை, 1930-க்கு அழையுங்கள்.', en: 'If the SMS has a 12-digit reference number, say it. If not, that is fine: call 1930.' },
  bank: { ta: 'எந்த வங்கி?', en: 'Which bank?' },
  when: { ta: 'எத்தனை மணிக்கு பணம் போனது?', en: 'What time did the money go?' },
  scam: { ta: 'அவர்கள் உங்களிடம் என்ன சொன்னார்கள்?', en: 'What did they tell you?' },
};
// The UTR is asked last: without the SMS she may not have it, and it must not block the rest.
// Once she has told something that named no trick, the open question becomes yes/no questions, asked
// straight after the amount. When they run out, the app stops asking.
function askOrder() {
  let m = missingFields(c);
  if (!c.scam && c.storyParts.length) {
    m = m.filter(f => f !== 'scam');
    if (openProbe(c)) m.splice(m[0] === 'amount' ? 1 : 0, 0, 'scam');
  }
  return [...m.filter(f => f !== 'utr'), ...m.filter(f => f === 'utr')];
}
const probing = () => (!amountPending(c) && askOrder()[0] === 'scam' ? openProbe(c) : null);
const probeLine = p => join(p, { ta: 'ஆமா, இல்ல, அல்லது தெரியாது என்று சொல்லுங்கள்.', en: 'Say yes, no or not sure.' });
function nextPrompt() {
  const [first] = askOrder();
  if (first === 'scam' && openProbe(c)) return probeLine(openProbe(c));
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
  if (!answerMismatch(c, answer).ok) return null;
  render();
  return say(join(mismatchReply(answer), nextPrompt()));
}

function giveProbe(answer) {
  const had = caseAdvice();
  const r = answerProbe(c, answer);
  if (!r.ok) return null;
  render();
  const noted = r.scam ? [{ ta: `குறித்துள்ளேன்: ${r.scam.ta}.`, en: `Noted: ${r.scam.label}.` }] : r.done ? [DONE_LINE] : [];
  return say(join(...adviceLines(caseAdvice().filter(id => !had.includes(id))), ...noted, nextPrompt()));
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

// Every utterance (spoken, simulated or typed) goes through here, one at a time: a second one
// waits while the AI listener is still reading the first.
let turns = Promise.resolve();
function handleUtterance(...args) { turns = turns.then(() => takeTurn(...args)).catch(err => console.error(err)); return turns; }

function working(ta, en) { sayCount += 1; stopSpeaking(); const bar = $('#say'); bar.hidden = false; bar.replaceChildren(...bi(ta, en)); }

async function takeTurn(raw, source, subtitle = '', sample = false) {
  const text = maskSecrets(raw).trim();
  if (!text) return;
  const others = source === 'voice' && !sample ? otherReadings().map(maskSecrets) : [];
  if (!sample && obey(text, others)) return;
  openCase();
  if (!sample) c.demo = false;
  if (source === 'typed') c.typedTurns++; else c.voiceTurns++;
  const question = asksWhatsLeft(text);
  $('#heard').lang = '';
  // replaceChildren would print an absent subtitle as the word "null", so it is left out instead.
  $('#heard').replaceChildren(
    el('span', { text: `“${text}”`, lang: langOf(text) }),
    ...(subtitle ? [el('small', { text: `English: ${subtitle}` })] : []),
  );
  if (question) { render(); const done = answerWhatsLeft(); if (source === 'voice') listenAfter(done); return; }
  const fix = parseCorrection(text);
  const probe = fix ? null : probing();
  const tellsMore = () => classifyStory(text).scam || spokenAmounts(text).length;
  if (probe && !tellsMore()) {
    const said = [text, ...others].map(yesNo).find(Boolean);
    if (said) { const done = giveProbe(said); if (source === 'voice') listenAfter(done); return; }
  }
  // While the amount question is open, a short "same / another / not sure" answers it.
  const answer = amountUnconfirmed(c) && fix?.kind !== 'last_digit' ? parseMismatchAnswer(text) : null;
  if (answer) { const done = giveAnswer(answer); if (source === 'voice') listenAfter(done); return; }
  let reply;
  if (fix) reply = correctionReply(applyCorrection(c, text));
  else {
    let heard = {};
    if (aiOn() && !sample) { // sample sentences are fixed, so they stay on the rules alone
      const mine = c;
      render();
      working('புரிந்துகொள்கிறேன்…', 'Understanding…');
      heard = (await understand('story', text, amountPending(c), probe ? probe.id : '')) || {};
      if (mine !== c) return; // the case was cleared while waiting
      if (amountPending(c) && heard.answer) { log(c, 'Her answer (AI listening)', 'pass', heard.answer); const done = giveAnswer(heard.answer); if (source === 'voice') listenAfter(done); return; }
      if (probe && heard.reply && !heard.scam && !tellsMore()) { log(c, 'Her answer (AI listening)', 'pass', heard.reply); const done = giveProbe(heard.reply); if (source === 'voice') listenAfter(done); return; }
    }
    if (others.length) {
      const again = secondHearing(text, others);
      if (!heard.amount && again.amount) heard = { ...heard, amount: again.amount, amountBy: 'second hearing' };
      if (!heard.scam && again.scam) heard = { ...heard, scam: again.scam, scamBy: 'second hearing' };
    }
    const had = caseAdvice();
    applyStory(c, text, Date.now(), heard);
    const parts = adviceLines(caseAdvice().filter(id => !had.includes(id)));
    if (c.amountSource === 'voice' && c.amount) parts.push({ ta: `தொகை ${c.amount} ரூபாய் என்று குறித்துள்ளேன்.`, en: `I noted ${c.amount} rupees.` });
    if (c.doubt) parts.push({ ta: `அல்லது ${c.doubt} ரூபாயா? தவறு என்றால் "தொகை" என்று சொல்லி சரியான எண்ணைச் சொல்லுங்கள்.`, en: `Or was it ${c.doubt}? If it is wrong, say "amount" and the right number.` });
    // The question comes alone, so she knows what to answer.
    reply = join(...parts, amountPending(c) ? mismatchQuestion(c.mismatch) : nextPrompt());
  }
  render();
  const done = say(reply);
  if (source === 'voice' && !sample) listenAfter(done);
}

// ---------- Hands-free ----------
// After each reply she can simply speak: the microphone opens when the reply has been spoken.
// A tap, "stop", or two silences in a row end it.
const handsFree = () => canListen && $('#handsFree').checked;
let autoMic = false, silences = 0;
// The microphone that fits what is on the screen now.
function micNow() {
  if ($('#pilot').open) return $('#pilotMic');
  if (!$('#panelReal').hidden) return $('#msgMic');
  if (!$('#onCall').hidden) return $('#onCallMic');
  if (probing()) return $('#probeMic');
  return amountPending(c) ? $('#answerMic') : $('#micBtn');
}
async function listenAfter(spoken, button = micNow) {
  if (!handsFree()) return;
  const mine = sayCount;
  await spoken;
  const target = button();
  if (mine !== sayCount || !handsFree() || document.hidden || !target || !target.getClientRects().length || document.querySelector('.listening')) return;
  autoMic = true;
  target.click();
  autoMic = false;
}
// Nothing heard on a microphone that opened by itself: the question is asked once more, then it waits.
function quiet() {
  silences += 1;
  if (silences < 2 && lastLine) listenAfter(say(lastLine));
  else toast(T('தயாரானதும் மைக்கைத் தொடுங்கள்.', 'Tap the microphone when you are ready.'));
}

// "Yes", "no" or "I have hung up" while she is on the first two screens.
const HUNG_UP = /துண்டி|வெச்சிட்ட|வெச்சுட்ட|வைத்துவிட்ட|கட் (?:பண்ணிட்ட|செஞ்சிட்ட)|ஆச்சு|முடிஞ்ச|hung up|\b(?:done|finished|cut|ok|okay)\b|vechitten|cut pannitten|रख दिया|काट दिया/i;
let misses = 0; // replies on these screens that were neither
function onCallAnswer(text) {
  const others = otherReadings();
  const all = [text, ...others];
  const said = all.map(yesNo).find(Boolean);
  const hanging = !$('#hangUp').hidden;
  if (hanging && (said === 'yes' || all.some(t => HUNG_UP.test(t)))) { misses = 0; $('#hungUp').click(); return; }
  if (obey(text, others)) return;
  if (!hanging && (said === 'no' || said === 'yes')) { misses = 0; $(said === 'no' ? '#onCallNo' : '#onCallYes').click(); return; }
  misses += 1;
  const done = say(hanging ? { ta: 'போனைத் துண்டித்த பிறகு "ஆச்சு" என்று சொல்லுங்கள்.', en: 'After you hang up, say "done".' }
    : { ta: 'ஆமா அல்லது இல்ல என்று சொல்லுங்கள்.', en: 'Please say yes or no.' });
  if (misses < 3) listenAfter(done);
}

// ---------- Spoken commands ----------
const HELP = { ta: 'நீங்கள் சொல்லலாம்: மறுபடியும், அடுத்து என்ன, விவரங்கள் காட்டு, இது உண்மையா, நான் ஏமாந்தேன், நிறுத்து.', en: 'You can say: repeat, what is next, show my details, is this real, I have been cheated, stop.' };
const TELL_FIRST = { ta: 'முதலில் நடந்ததைச் சொல்லுங்கள்.', en: 'First tell me what happened.' };
// Runs a short spoken command. Returns false for anything else, which is then read as her story.
function obey(text, others = []) {
  const id = [text, ...others].map(command).find(Boolean);
  if (!id) return false;
  silences = 0;
  const pilot = $('#pilot').open;
  const then = line => listenAfter(say(line));
  const toCase = () => { if (pilot) $('#pilot').close(); openCase(); render(); };
  if (id === 'stop') {
    stopSpeaking(); dropMic(); sayCount += 1;
    toast(T('நிறுத்திவிட்டேன். தேவைப்படும்போது மைக்கைத் தொடுங்கள்.', 'Stopped. Tap the microphone when you need me.'));
  } else if (id === 'repeat') listenAfter(pilot ? readCard() : say(lastLine || HELP));
  else if (id === 'help') then(HELP);
  else if (pilot && (id === 'next' || id === 'back')) listenAfter(stepCard(id === 'next' ? 1 : -1));
  else if (id === 'close') { if (pilot) $('#pilot').close(); then({ ta: 'மூடிவிட்டேன்.', en: 'Closed.' }); }
  else if (id === 'next') { if (c.started) { openCase(); render(); listenAfter(answerWhatsLeft()); } else then(HELP); }
  else if (id === 'back' || id === 'cheated') { toCase(); then(nextPrompt()); }
  else if (id === 'details') {
    toCase(); openPilot();
    if ($('#pilot').open) listenAfter(readCard()); else then(join(TELL_FIRST, nextPrompt()));
  } else if (id === 'check') {
    if (pilot) $('#pilot').close();
    showTab('real');
    then({ ta: 'அந்தச் செய்தி அல்லது அழைத்தவர் என்ன சொன்னார் என்று சொல்லுங்கள்.', en: 'Tell me what the message or the caller said.' });
  } else if (id === 'call') {
    // A phone call can only be started by her own tap, and the microphone then belongs to the call.
    if (pilot) $('#pilot a.call').focus(); else { toCase(); goToCall(); }
    say({ ta: '1930-க்கு அழைக்க, சிவப்புப் பொத்தானைத் தொடுங்கள்.', en: 'To call 1930, tap the red button.' });
  } else if (id === 'family') {
    toCase();
    if ($('#kitCard').hidden) then(join(TELL_FIRST, nextPrompt()));
    else { $('#familyBtn').focus({ preventScroll: true }); $('#familyBtn').scrollIntoView({ block: 'center' }); say({ ta: 'குடும்பத்திற்கு அனுப்ப, WhatsApp பொத்தானைத் தொடுங்கள்.', en: 'To tell your family, tap the WhatsApp button.' }); }
  }
  return true;
}

// ---------- AI listening ----------
let aiThere; // not yet known
const aiOn = () => aiThere && $('#aiToggle').checked && navigator.onLine !== false;
function aiNote() {
  const named = typeof aiThere === 'string' ? ` (${aiThere})` : '';
  const note = aiThere === undefined ? { ta: 'AI உதவி: சரிபார்க்கிறது…', en: 'AI listening: checking…' }
    : aiThere === null ? { ta: 'AI உதவி: செலவு வரம்பு காரணமாக இப்போது இல்லை. உள்ளமைந்த விதிகள் வேலை செய்கின்றன.', en: 'AI listening is off because of its spending limit. The built-in rules are working.' }
    : !aiThere ? { ta: 'AI உதவி: சாவி அமைக்கப்படவில்லை. உள்ளமைந்த விதிகள் வேலை செய்கின்றன.', en: 'AI listening: key not set. The built-in rules are working.' }
    : $('#aiToggle').checked ? { ta: `AI உதவி இயக்கத்தில். நீங்கள் சொல்வது AI சேவைக்கு${named} அனுப்பப்படும்; OTP, PIN, நீண்ட எண்கள் முதலில் மறைக்கப்படும்.`, en: `AI listening is on. Your words go to an AI service${named}; OTPs, PINs and long numbers are hidden first.` }
    : { ta: 'AI உதவி அணைக்கப்பட்டுள்ளது. எதுவும் AI-க்கு அனுப்பப்படாது.', en: 'AI listening is off. Nothing is sent to the AI.' };
  $('#aiNote').replaceChildren(...bi(note.ta, note.en));
  $('#aiNote').dataset.ready = String(!!aiThere);
  $('#aiToggle').disabled = !aiThere;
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
  listenAfter(say(join(...adviceLines(caseAdvice().filter(id => !had.includes(id))), reply)));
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
    const [count, unit] = g.mins < 180 ? [g.mins, T('நிமிடம்', 'min')] : g.mins < 2880 ? [Math.floor(g.mins / 60), T('மணி', 'hours')] : [Math.floor(g.mins / 1440), T('நாள்', 'days')];
    // The unit sits on its own smaller line, so a long Tamil word is never cut inside the ring.
    t1.replaceChildren(el('span', { text: String(count) }), ' ', el('small', { text: unit }));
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
  const count = payments(c).length;
  const rows = [
    [T('தொகை', 'Amount'), count ? `${inr(totalAmount(c))}${count > 1 ? T(` (${count} பணம்)`, ` in ${count} payments`) : ''}${amountUnconfirmed(c) ? T(' · உறுதி இல்லை', ' · not confirmed') : ''}` : ''],
    ['UTR', payments(c).map(p => p.utr).filter(Boolean).join(', ') || c.utr || ''],
    [T('வங்கி', 'Bank'), c.bank?.name || ''], [T('மோசடியாளர் எண்', 'Scammer phone'), c.suspectPhone || ''],
    [T('நேரம்', 'Time'), earliestPayment(c, true) ? new Date(earliestPayment(c, true).when).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''],
    [T('மோசடி வகை', 'Scam type'), c.scam ? T(c.scam.ta, c.scam.label) : ''], // longest value, so it comes last
  ];
  $('#facts').replaceChildren(...rows.flatMap(([k, v], i) => [el('dt', { text: k, class: i ? '' : 'amount' }),
    el('dd', { text: v || T('இன்னும் தேவை', 'still needed'), class: [i ? '' : 'amount', v ? '' : 'missing'].join(' ').trim() })]));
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
  const probe = probing();
  $('#probe').hidden = !probe;
  if (probe) $('#probeText').replaceChildren(...bi(probe.ta, probe.en));
  $('#ask').hidden = pending || !!probe || !m.length || !(c.storyParts.length || c.sms);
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
  document.querySelectorAll('#evidence input').forEach((box, i) => { box.checked = c.evidence.includes(i); });
  const count = $('#evidenceCount'), kept = c.evidence.length;
  count.textContent = T(`${EVIDENCE.length}-ல் ${kept} வைத்துள்ளீர்கள்`, `${kept} of ${EVIDENCE.length} kept`);
  count.style.setProperty('--p', String(kept / EVIDENCE.length));
}

// ---------- What is left? ----------
// Where each step is done. She marks it herself: the app cannot see a call or a government form.
function stepAction(id) {
  const link = (href, ta, en) => el('a', { class: 'btn', href, ...(href.startsWith('tel:') ? {} : { target: '_blank', rel: 'noopener noreferrer' }), text: T(ta, en) });
  const show = (target, ta, en) => el('button', { type: 'button', text: T(ta, en), onclick: () => $(target).scrollIntoView({ block: 'center' }) });
  if (id === 'called') return link('tel:1930', '1930-க்கு அழை', 'Call 1930');
  if (id === 'notice') return show('#notice', 'அறிவிப்பைக் காட்டு', 'Show the notice');
  if (id === 'filed') return link('https://cybercrime.gov.in', 'தளத்தைத் திற', 'Open the portal');
  if (id === 'evidence') return show('#evidence', 'பட்டியலைக் காட்டு', 'Show the list');
  return link(whatsappLink(familyMessage(c)), 'WhatsApp-ல் அனுப்பு', 'Send on WhatsApp');
}
function markStep(id) {
  const now = !c.done[id];
  if (now) c.done[id] = new Date().toISOString(); else delete c.done[id];
  const step = progress(c, EVIDENCE.length).items.find(s => s.id === id);
  log(c, now ? 'She marked a step done' : 'She reopened a step', now ? 'pass' : 'warn', step.en);
  render();
  document.querySelector(`[data-step="${id}"]`)?.focus({ preventScroll: true });
  if (now) say(whatsLeft(c, EVIDENCE.length));
}
function renderProgress() {
  const card = $('#progressCard');
  card.hidden = $('#kitCard').hidden;
  if (card.hidden) return;
  const { items, count, next } = progress(c, EVIDENCE.length);
  card.style.setProperty('--p', String(count / items.length));
  $('#progressRing').textContent = `${count}/${items.length}`;
  $('#progressCount').textContent = next ? T(`அடுத்தது: ${next.doTa}`, `Next: ${next.doEn}`) : T('எல்லா வேலைகளும் குறிக்கப்பட்டன ✓', 'All steps marked done ✓');
  $('#progressList').replaceChildren(...items.map(s => {
    const isNext = s.id === next?.id;
    // Evidence is done by its ticks, and a saved acknowledgement number shows she called.
    const fixed = s.id === 'evidence' || (s.id === 'called' && !!c.ack);
    return el('li', { class: [s.done ? 'done' : '', isNext ? 'next' : ''].join(' ').trim() },
      el('span', { class: 'what' }, ...bi(s.ta, s.en)),
      el('span', { class: 'acts' },
        isNext ? stepAction(s.id) : null,
        fixed ? null : el('button', { type: 'button', class: s.done ? 'undo' : 'mark', 'data-step': s.id,
          'aria-label': `${s.done ? T('மாற்று', 'Undo') : T('முடித்தேன்', 'I did this')}: ${T(s.ta, s.en)}`,
          text: s.done ? T('மாற்று', 'Undo') : T('முடித்தேன்', 'I did this'), onclick: () => markStep(s.id) })),
      s.done ? el('span', { class: 'sr', text: T('முடிந்தது', 'Done') }) : null);
  }));
}
function answerWhatsLeft() {
  if ($('#progressCard').hidden) return say(nextPrompt());
  $('#progressCard').scrollIntoView({ block: 'nearest' });
  return say(whatsLeft(c, EVIDENCE.length));
}

function render() {
  renderClocks(); renderFacts(); renderQuestions(); renderKit(); renderProgress(); renderTrace(); renderSteps(); renderEvidence();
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
    el('ul', {}, ...EVIDENCE.map((e, i) => el('li', { text: `${c.evidence.includes(i) ? '☑' : '☐'} ${e}` }))),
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
function readCard() { return say(cards[at].say); }
function stepCard(by) { at = Math.max(0, Math.min(at + by, cards.length - 1)); showCard(); return readCard(); }

// ---------- Tab 2 ----------
const trusted = () => $('#trustBox').value.split('\n').map(s => s.trim()).filter(Boolean);
const VERDICTS = {
  HIGH_RISK: { cls: 'alert', head: { ta: 'ஆபத்து!', en: 'High risk' }, ta: 'பணம் அனுப்பாதீர்கள். லிங்க்கைத் தொடாதீர்கள். OTP, PIN எதையும் சொல்லாதீர்கள்.', en: 'Do not pay, do not tap any link, do not share any code.' },
  WARNING: { cls: 'warn', head: { ta: 'எச்சரிக்கை', en: 'Warning signs' }, ta: 'எதுவும் செய்வதற்கு முன் குடும்பத்தினரிடம் கேளுங்கள்.', en: 'Ask family before you act.' },
  // The rules know only some tricks, so this is never worded as "safe".
  NO_SIGNS: { cls: 'info', head: { ta: 'மோசடி அறிகுறி எதுவும் தெரியவில்லை', en: 'No scam signs found' }, ta: 'ஆனாலும் இது பாதுகாப்பானது என்று அர்த்தமில்லை. OTP, PIN சொல்லாதீர்கள். பணம் கேட்டால் முதலில் குடும்பத்தினரிடம் கேளுங்கள்.', en: 'That does not prove it is safe. Never share a code. If money is asked for, ask family first.' },
  VERIFIED: { cls: 'info', head: { ta: 'அனுப்புநர் குடும்பப் பட்டியலில் உள்ளார்', en: 'Sender is on your family list' }, ta: 'பெயரைப் போலியாகக் காட்ட முடியும். OTP யாரிடமும் சொல்லாதீர்கள்.', en: 'Names can be faked, so never share a code.' },
};
const verdictLine = V => ({ ta: `${V.head.ta}. ${V.ta}`.replace('!.', '!'), en: `${V.head.en}. ${V.en}` });
let checked = null; // the last message check, so it can be redrawn when the screen language changes
let installedAsked = false;
function checkCards(r) {
  const f = r.flags;
  return [f.forwarding && 'forwarding', (f.installed || installedAsked) && 'installed', f.relative && 'relative', f.autopay && 'autopay', f.pinTip && 'pinTip'].filter(Boolean);
}
function drawVerdict() {
  if (!checked) { showCards('#realCards', installedAsked ? ['installed'] : []); return; }
  const { r, text, sender, why } = checked;
  const V = VERDICTS[r.verdict];
  const ask = whatsappLink(`Please check this message before I act. From: ${sender || 'unknown'}. "${text}"`);
  $('#verdict').hidden = false;
  $('#verdict').className = V.cls;
  $('#verdict').replaceChildren(
    el('p', { class: 'headline' }, ...bi(V.head.ta, V.head.en)),
    el('p', { class: 'shout' }, ...bi(V.ta, V.en)),
    ...(why ? [el('div', { class: 'why' },
      el('h3', {}, ...(why.ai ? bi('ஏன்? (AI கருத்து)', 'Why? (AI second opinion)') : why.kind === 'trick' ? bi('ஏன்?', 'Why?') : bi('இந்தச் செய்தி என்ன சொல்கிறது?', 'What this message says'))),
      el('p', {}, ...bi(why.ta, why.en)))] : []),
    el('div', { class: 'row' },
      // An ordinary debit message she did not expect goes straight into the case, SMS and all.
      why?.kind === 'debit' ? el('button', { type: 'button', class: 'big danger', text: T('இந்தப் பணம் நான் அனுப்பவில்லை →', 'I did not make this payment →'), onclick: () => { offerSms(text); goToCall(); } }) : null,
      el('a', { class: 'btn big', href: ask, target: '_blank', rel: 'noopener noreferrer', text: T('குடும்பத்தினரிடம் கேள்', 'Ask family') }),
      r.verdict === 'HIGH_RISK' ? el('a', { class: 'btn big', href: 'https://sancharsaathi.gov.in/sfc', target: '_blank', rel: 'noopener noreferrer', text: T('Chakshu-வில் புகார் செய்', 'Report on Chakshu') }) : null,
      why?.kind === 'debit' ? null : el('button', { type: 'button', class: 'big danger', text: T('ஏற்கனவே பணம் அனுப்பிவிட்டேன் →', 'I already paid → Golden Hour'), onclick: () => { openCase(); render(); say(nextPrompt()); goToCall(); } })),
  );
  showCards('#realCards', checkCards(r));
}
async function runCheck() {
  const text = maskSecrets($('#msgBox').value);
  if (!text.trim()) { toast(T('முதலில் செய்தியை ஒட்டுங்கள் அல்லது பேசுங்கள்.', 'Paste or speak the message first.')); return; }
  const sender = $('#senderBox').value;
  const result = checkMessage(text, sender, trusted());
  const mine = { r: result, text, sender, why: explainMessage(text, sender, result) };
  checked = mine;
  installedAsked = false;
  if (aiOn() && result.verdict !== 'HIGH_RISK') {
    $('#verdict').hidden = true;
    working('AI-யும் சரிபார்க்கிறது…', 'The AI is also checking…');
    const second = await understand('check', text);
    if (checked !== mine) return;
    if (second?.scam) {
      const reason = AI_WHY[second.reason] || AI_WHY.other;
      mine.r = { ...result, verdict: 'HIGH_RISK', trace: [...result.trace, { rule: 'AI second opinion', status: 'fail', detail: reason.en }] };
      mine.why = { kind: 'trick', ai: true, ...reason };
    } else if (second) mine.r = { ...result, trace: [...result.trace, { rule: 'AI second opinion', status: 'pass', detail: 'No clear scam sign. The rules\u2019 answer stands' }] };
  }
  drawVerdict();
  renderTrace(checked.r.trace);
  showScore(`Message check: ${checked.r.trace.filter(t => t.status === 'fail').length} of ${checked.r.trace.length} warning signs`);
  // One thing at a time: an advice card says what to do; otherwise she hears why. A bank message is
  // explained before the verdict.
  const line = verdictLine(VERDICTS[checked.r.verdict]), cardsNow = adviceLines(checkCards(checked.r)), { why } = checked;
  const done = say(join(...(cardsNow.length || !why ? [line, ...cardsNow] : why.kind === 'trick' ? [line, why] : [why, line])));
  $('#verdict').scrollIntoView({ block: 'nearest' });
  return done;
}
// "I installed a file from WhatsApp", from either tab.
function showInstalled(inCase) {
  if (inCase) { c.installed = true; log(c, 'She installed a file from WhatsApp', 'warn', 'Showing the safety steps'); render(); }
  else { installedAsked = true; drawVerdict(); }
  document.querySelector(`${inCase ? '#caseCards' : '#realCards'} [data-card="installed"]`)?.scrollIntoView({ block: 'nearest' });
  say(ADVICE.installed);
}

// Where each microphone button sends her when voice cannot be used.
function typeInstead(button) {
  if (button.id === 'onCallMic') { $('#onCallYes').focus(); return { ta: 'பொத்தானைத் தொடுங்கள்.', en: 'Tap a button instead.' }; }
  if (button.id === 'answerMic') {
    $('[data-answer]').focus({ preventScroll: true });
    $('#mismatch').scrollIntoView({ block: 'center' });
    return { ta: 'பதில் பொத்தான்களில் ஒன்றைத் தொடுங்கள்.', en: 'Tap one of the answer buttons.' };
  }
  if (button.id === 'probeMic') { $('[data-probe]').focus({ preventScroll: true }); return { ta: 'பதில் பொத்தான்களில் ஒன்றைத் தொடுங்கள்.', en: 'Tap one of the answer buttons.' }; }
  if (button.id === 'pilotMic') { $('#pilotNext').focus(); return { ta: 'பொத்தான்களைப் பயன்படுத்துங்கள்.', en: 'Use the buttons.' }; }
  const box = $(button.id === 'msgMic' ? '#msgBox' : button.id === 'ackMic' ? '#ackBox' : '#typeBox');
  const closed = box.closest('details');
  if (closed) closed.open = true;
  box.focus({ preventScroll: true });
  box.scrollIntoView({ block: 'center' });
  return { ta: 'இங்கே தட்டச்சு செய்யுங்கள்.', en: 'Type here instead.' };
}

// ---------- Voice and browser notes ----------
// Said on screen from the start, so a microphone or Tamil voice that is missing is not a surprise.
const SAFARI = /^((?!chrome|chromium|android|edg).)*safari/i.test(navigator.userAgent);
function browserNote() {
  const note = !canListen ? { ta: 'இந்த உலாவியில் குரல் வேலை செய்யாது. Android அல்லது கணினியில் Chrome, அல்லது Edge பயன்படுத்துங்கள். தட்டச்சு செய்யலாம்; மற்ற அனைத்தும் வேலை செய்யும்.', en: 'Voice does not work in this browser. Use Chrome on Android or a computer, or Edge. You can type instead; everything else works.' }
    : navigator.onLine === false ? { ta: 'இணையம் இல்லை. குரலுக்கு இணையம் தேவை. தட்டச்சு செய்யலாம்.', en: 'No internet. Voice needs internet. You can type instead.' }
    : SAFARI ? { ta: 'குரல் Chrome அல்லது Edge-ல் சிறப்பாக வேலை செய்யும். இங்கே மைக் வேலை செய்யாவிட்டால் தட்டச்சு செய்யுங்கள்.', en: 'Voice works best in Chrome or Edge. If the mic does not work here, type instead.' }
    : null;
  $('#browserNote').hidden = !note;
  if (note) $('#browserNote').replaceChildren(...bi(note.ta, note.en));
}
async function checkTamilVoice() {
  const found = await voiceReady('ta-IN');
  const note = !canSpeak ? { ta: 'இந்த உலாவியால் சத்தமாகப் படிக்க முடியாது. திரையில் உள்ளதைப் படியுங்கள்.', en: 'This browser cannot read aloud. Read the text on the screen.' }
    : found ? { ta: 'இந்தக் கருவியில் தமிழ்க் குரல் உள்ளது ✓', en: 'Tamil voice found on this device ✓' }
    : { ta: 'இந்தக் கருவியில் தமிழ்க் குரல் இல்லை. தமிழைத் திரையில் படியுங்கள்; பதில்கள் ஆங்கிலத்தில் ஒலிக்கும்.', en: 'No Tamil voice on this device. Tamil shows as text; replies are spoken in English.' };
  const line = $('#voiceCheck');
  line.hidden = false;
  line.dataset.found = String(found);
  line.replaceChildren(...bi(note.ta, note.en));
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
  stopListening(); stopSpeaking();
  c = newCase(); store.del(CASE_KEY); checked = null; installedAsked = false;
  if ($('#choice').open) $('#choice').close();
  for (const id of ['#smsBox', '#typeBox', '#msgBox', '#senderBox']) $(id).value = '';
  for (const id of ['#caseScreen', '#onCall', '#hangUp', '#say', '#demoEcho', '#verdict']) $(id).hidden = true;
  $('#heard').replaceChildren(); $('#realCards').replaceChildren(); $('#startScreen').hidden = false;
  showTab('cheated'); render(); store.del(CASE_KEY);
}

// ---------- Wiring ----------
function on(id, fn) { $(id).addEventListener('click', fn); }

async function micInto(button, handle, show = t => { $('#heard').textContent = t; $('#heard').lang = langOf(t); }) {
  if (button.classList.contains('listening')) { silences = 2; stopListening(); return; }
  const auto = autoMic;
  let nothing = false;
  if (!auto) silences = 0;
  stopSpeaking();
  button.classList.add('listening');
  const mine = ++micTurn;
  const label = button.querySelector('small') || button.querySelector('span:not([lang])') || button;
  const main = label !== button && button.querySelector('span[lang="ta"]');
  const old = label.textContent, oldMain = main && main.textContent;
  label.textContent = main ? 'Listening… tap again to stop' : T('கேட்கிறேன்… நிறுத்த மீண்டும் தொடுங்கள்', 'Listening… tap again to stop');
  if (main) main.textContent = 'கேட்கிறேன்… நிறுத்த மீண்டும் தொடுங்கள்';
  const text = await hear(show, () => typeInstead(button), () => mine !== micTurn, () => { nothing = true; return auto; });
  button.classList.remove('listening'); label.textContent = old;
  if (main) main.textContent = oldMain;
  if (text) { silences = 0; handle(text); }
  else if (auto && nothing && mine === micTurn) quiet();
}

function saveAck(value) {
  const digits = wordsToDigits(value).replace(/\D/g, '');
  if (digits.length < 8) { toast(T('அந்த எண் மிகச் சிறியதாக உள்ளது.', 'That number looks too short.')); return; }
  c.ack = digits;
  log(c, 'Acknowledgement number saved', 'pass', digits);
  render();
  say({ ta: 'எண் சேமிக்கப்பட்டது. cybercrime.gov.in-ல் புகாரைப் பூர்த்தி செய்யுங்கள்.', en: 'Saved. Now complete your complaint at cybercrime.gov.in.' });
}

for (const id of ['#onCallYes', '#onCallNo', '#hungUp', '#pilotNext', '#pilotBack', '#pilotRead', '#pilotClose']) on(id, dropMic); // registered first, so it runs before the reply
on('#startBtn', () => { $('#startScreen').hidden = true; $('#onCall').hidden = false; $('#onCallYes').focus(); listenAfter(say({ ta: 'இது உங்கள் தவறு இல்லை. படிப்படியாக உதவுகிறேன். அவர்கள் இன்னும் லைனில் இருக்கிறார்களா?', en: 'It is not your fault. I will help you step by step. Are they still talking to you?' }), () => $('#onCallMic')); });
on('#onCallYes', () => { $('#hangUp').hidden = false; $('#hungUp').focus({ preventScroll: true }); $('#hangUp').scrollIntoView({ block: 'nearest' }); listenAfter(say({ ta: 'இப்போதே போனைத் துண்டியுங்கள். காவல்துறை வீடியோ காலில் கைது செய்யாது.', en: 'Hang up now. Police never arrest anyone on a video call.' }), () => $('#onCallMic')); });
for (const id of ['#onCallNo', '#hungUp']) on(id, () => { openCase(); render(); listenAfter(say({ ta: 'பயப்படாதீர்கள். முதலில் 1930-க்கு அழையுங்கள். பிறகு வங்கி SMS-ஐ இங்கே பேஸ்ட் செய்யுங்கள், அல்லது நடந்ததைச் சொல்லுங்கள்.', en: 'Do not worry. Call 1930 first. Then paste the bank SMS, or tell me what happened.' }), () => $('#micBtn')); goToCall(); });
on('#onCallMic', () => micInto($('#onCallMic'), onCallAnswer, () => {}));
// One tap, then voice: the microphone opens by itself after every reply.
on('#startVoice', () => { $('#handsFree').checked = true; store.set(FREE_KEY, 'on'); $('#startBtn').click(); });
on('#probeMic', () => micInto($('#probeMic'), t => handleUtterance(t, 'voice')));
document.querySelectorAll('[data-probe]').forEach(b => b.addEventListener('click', () => { dropMic(); const done = giveProbe(b.dataset.probe); if (done) listenAfter(done); }));
on('#pilotMic', () => micInto($('#pilotMic'), t => { if (!obey(t, otherReadings())) listenAfter(say({ ta: 'அடுத்தது, முந்தையது, மறுபடியும் அல்லது மூடு என்று சொல்லுங்கள்.', en: 'Say next, back, repeat or close.' })); }, () => {}));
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
on('#pilotNext', () => { stepCard(1); if ($('#pilotNext').disabled) $('#pilotClose').focus(); });
on('#pilotBack', () => { stepCard(-1); if ($('#pilotBack').disabled) $('#pilotNext').focus(); });
on('#pilotRead', readCard);
on('#pilotClose', () => $('#pilot').close());
on('#copyNotice', () => { copy($('#notice').textContent); log(c, 'Bank notice copied', 'pass', new Date().toLocaleString('en-IN')); renderTrace(); });
on('#ackSave', () => saveAck($('#ackBox').value));
on('#ackMic', () => micInto($('#ackMic'), saveAck));
on('#printBtn', () => { buildPrint(); window.print(); });
on('#checkBtn', runCheck);
// Speaking about a call has no sender, so an old sender name must not vouch for it.
on('#msgMic', () => {
  const before = $('#msgBox').value;
  micInto($('#msgMic'), t => {
    if (obey(t, otherReadings())) { $('#msgBox').value = before; return; } // a command is not a message to check
    $('#msgBox').value = maskSecrets(t); $('#senderBox').value = '';
    runCheck().then(() => listenAfter(Promise.resolve()));
  }, t => { $('#msgBox').value = t; });
});
on('#answerMic', () => micInto($('#answerMic'), t => handleUtterance(t, 'voice')));
document.querySelectorAll('[data-answer]').forEach(b => b.addEventListener('click', () => { dropMic(); giveAnswer(b.dataset.answer); }));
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

$('#evidence').append(...EVIDENCE.map((text, i) => {
  const box = el('input', { type: 'checkbox', onchange: e => { c.evidence = e.target.checked ? [...c.evidence, i] : c.evidence.filter(n => n !== i); render(); } });
  return el('li', {}, el('label', {}, box, el('span', { text, 'data-ta': EVIDENCE_TA[i] })));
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
  $('#voiceBadge').hidden = true; // the Tamil-voice note returns with the next Tamil reply
  render(); drawVerdict();
}));
for (const [id, key, fallback] of [['#aiToggle', AI_KEY, 'on'], ['#handsFree', FREE_KEY, 'off']]) {
  $(id).checked = (store.get(key) || fallback) === 'on';
  $(id).addEventListener('change', () => { store.set(key, $(id).checked ? 'on' : 'off'); if (!$(id).checked) { sayCount += 1; stopListening(); } aiNote(); });
}
aiNote();
const findAi = () => { if (navigator.onLine !== false) aiReady().then(ready => { aiThere = ready; aiNote(); }); };
findAi();
addEventListener('online', findAi);
browserNote();
for (const type of ['online', 'offline']) addEventListener(type, browserNote);
checkTamilVoice();
onVoicesChanged(checkTamilVoice);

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

// Larger text, for tired eyes.
function textSize(large) {
  document.documentElement.dataset.text = large ? 'large' : '';
  $('#textSize').setAttribute('aria-pressed', String(large));
}
textSize(store.get(SIZE_KEY) === 'large');
on('#textSize', () => { const large = $('#textSize').getAttribute('aria-pressed') !== 'true'; textSize(large); store.set(SIZE_KEY, large ? 'large' : ''); });
on('#progressRead', answerWhatsLeft);
on('#traceToggle', () => { const open = $('.trace').classList.toggle('open'); $('#traceToggle').setAttribute('aria-expanded', String(open)); });

if (c.started) openCase();
render();
// Coming back to a case in progress: what is left comes first.
if (c.started && progress(c, EVIDENCE.length).count) $('.clocks').after($('#progressCard'));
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
