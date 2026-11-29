// Voice in and out, using only the browser (Web Speech API). No keys, no server.
// Tap to start (not hold): elders often lift their finger mid-sentence.

const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
export const canListen = !!SR;
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

let rec = null;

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
    let finalText = '';
    let timer = null;
    const arm = ms => { clearTimeout(timer); timer = setTimeout(() => session.stop(), ms); };
    session.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript + ' ';
        else interim += r[0].transcript;
      }
      onInterim((finalText + interim).trim());
      arm(silenceMs);
    };
    session.onerror = e => { clearTimeout(timer); if (e.error === 'no-speech' || e.error === 'aborted') resolve(finalText.trim()); else reject(new Error(e.error)); };
    session.onend = () => { clearTimeout(timer); if (rec === session) rec = null; resolve(finalText.trim()); };
    session.start();
    arm(8000); // give up if she never starts
  });
}

export function stopListening() { if (rec) { try { rec.stop(); } catch { /* already stopped */ } } }

function pickVoice(lang) {
  const vs = speechSynthesis.getVoices();
  return vs.find(v => v.lang === lang) || vs.find(v => v.lang && v.lang.startsWith(lang.slice(0, 2))) || null;
}

// Speak slowly (rate 0.85). If the phone has no Tamil voice, the text stays on screen anyway.
export function speak(text, lang = 'ta-IN') {
  return new Promise(resolve => {
    if (!canSpeak || !text) return resolve();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = 0.85;
    const v = pickVoice(lang);
    if (v) u.voice = v;
    u.onend = resolve;
    u.onerror = resolve;
    speechSynthesis.speak(u);
    setTimeout(resolve, Math.min(20000, 1500 + text.length * 90)); // never hang the flow
  });
}

export const hasVoiceFor = lang => canSpeak && !!pickVoice(lang);
if (canSpeak) speechSynthesis.onvoiceschanged = () => {};
