// Voice in and out, using only the browser (Web Speech API). No keys, no server.
// Tap to start (not hold): elders often lift their finger mid-sentence.

const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
export const canListen = !!SR;
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

let rec = null;
let others = []; // the engine's other readings of the last thing heard
export const otherReadings = () => others;

// Listen until she stops talking for `silenceMs`. Calls onInterim with live text,
// resolves with the final transcript ('' if nothing was heard).
export function listen({ lang = 'ta-IN', silenceMs = 2500, onInterim = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    if (!SR) return reject(new Error('no_speech_recognition'));
    stopListening();
    const session = new SR(); // keep our own handle: an older session ending must not touch this one
    rec = session;
    session.lang = lang;
    session.continuous = true;
    session.interimResults = true;
    session.maxAlternatives = 4;
    others = [];
    let finalText = '';
    const finals = []; // each finished phrase, with all its readings
    const done = () => {
      if (rec === session || rec === null) {
        others = [1, 2, 3].map(k => finals.map(f => f[k] ?? f[0]).join(' ').trim())
          .filter((t, i, all) => t && t !== finalText.trim() && all.indexOf(t) === i);
      }
      resolve(finalText.trim());
    };
    let timer = null;
    const arm = ms => { clearTimeout(timer); timer = setTimeout(() => session.stop(), ms); };
    session.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { finalText += r[0].transcript + ' '; finals.push(Array.from({ length: r.length || 1 }, (_, k) => r[k]?.transcript?.trim())); }
        else interim += r[0].transcript;
      }
      onInterim((finalText + interim).trim());
      arm(silenceMs);
    };
    session.onerror = e => { clearTimeout(timer); if (e.error === 'no-speech' || e.error === 'aborted') done(); else reject(new Error(e.error)); };
    session.onend = () => { clearTimeout(timer); done(); if (rec === session) rec = null; };
    session.start();
    arm(8000); // give up if she never starts
  });
}

export function stopListening() { if (rec) { try { rec.stop(); } catch { /* already stopped */ } } }

// Why the microphone cannot be used, in words for her. The screen adds where to type instead.
export function micProblem(code) {
  if (code === 'no_speech_recognition') return { ta: 'இந்த உலாவியில் குரல் வேலை செய்யாது.', en: 'Voice does not work in this browser.' };
  if (code === 'not-allowed' || code === 'service-not-allowed') return { ta: 'மைக் அனுமதி அணைக்கப்பட்டுள்ளது. உலாவி அமைப்பில் மைக்கை அனுமதிக்கலாம்.', en: 'Microphone permission is off. You can allow it in your browser settings.' };
  if (code === 'network') return { ta: 'இணையம் இல்லை. குரலுக்கு இணையம் தேவை.', en: 'No internet. Voice needs internet.' };
  if (code === 'audio-capture') return { ta: 'மைக் கிடைக்கவில்லை.', en: 'No microphone was found.' };
  return { ta: 'மைக் வேலை செய்யவில்லை.', en: 'The microphone did not work.' };
}

// ---------- Speaking ----------
// Chrome can stop one long utterance after about 15 seconds, so a reply is spoken in short parts.
// A full stop ends a sentence only when a space follows it, so "Rs.48,500" stays whole.
export function splitForSpeech(text, max = 120) {
  const parts = [];
  for (let rest of String(text ?? '').replace(/([.!?।])\s+/g, '$1\n').split('\n')) {
    rest = rest.trim();
    while (rest.length > max) {
      const head = rest.slice(0, max + 1);
      const comma = head.lastIndexOf(', ');
      const space = head.lastIndexOf(' ');
      const at = comma >= max / 3 ? comma + 1 : space > 0 ? space : max;
      parts.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) parts.push(rest);
  }
  return parts;
}

function pickVoice(lang) {
  if (!canSpeak) return null;
  const vs = speechSynthesis.getVoices();
  return vs.find(v => v.lang === lang) || vs.find(v => v.lang && v.lang.startsWith(lang.slice(0, 2))) || null;
}

export const onVoicesChanged = fn => { if (canSpeak) speechSynthesis.addEventListener?.('voiceschanged', fn); };

// Chrome loads its voice list after the page opens. Wait once per language, briefly,
// before deciding that a voice is missing. Resolves true if the voice is there.
const waits = new Map();
export function voiceReady(lang, ms = 1500) {
  if (pickVoice(lang)) return Promise.resolve(true);
  if (!canSpeak) return Promise.resolve(false);
  if (!waits.has(lang)) waits.set(lang, new Promise(done => {
    const finish = () => { clearTimeout(timer); speechSynthesis.removeEventListener?.('voiceschanged', check); done(); };
    const check = () => { if (pickVoice(lang)) finish(); };
    const timer = setTimeout(finish, ms);
    onVoicesChanged(check);
  }));
  return waits.get(lang).then(() => !!pickVoice(lang));
}

let turn = 0;      // a newer reply, or the microphone, ends the one being spoken
let current = null; // Chrome can drop the end event of an utterance nothing refers to

export function stopSpeaking() {
  turn += 1;
  if (canSpeak) speechSynthesis.cancel();
}

function utter(text, lang) {
  return new Promise(resolve => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = 0.85;
    const v = pickVoice(lang);
    if (v) u.voice = v;
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 3000 + text.length * 150); // never hang the flow
    u.onend = done;
    u.onerror = done;
    current = u;
    speechSynthesis.speak(u);
  });
}

// Speak slowly (rate 0.85). `choose(found)` runs once the voice list is in, so it knows whether the
// wanted language has a voice, and returns { text, lang }. If there is none, the screen still shows it.
export async function speak(wanted, choose) {
  stopSpeaking();
  const mine = turn;
  // No wait when the voice is already there: some browsers only speak straight after a tap.
  if (canSpeak && !pickVoice(wanted)) await voiceReady(wanted);
  if (mine !== turn) return;
  const { text, lang } = choose(!!pickVoice(wanted));
  if (!canSpeak) return;
  for (const part of splitForSpeech(text)) {
    if (mine !== turn) return;
    await utter(part, lang);
  }
}
