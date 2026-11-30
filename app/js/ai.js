// Asks the AI listener on this site's own server. Every failure returns null, so the rules carry on.
import { hideNumbers, validStory, validCheck } from './aifields.js';

const URL_PATH = '/api/understand';
const SERVICES = { deepseek: 'DeepSeek', anthropic: 'Anthropic' }; // only these names are ever shown

// The name of the AI service when a server with a key is there (true if it does not name one).
// A plain file server or Docker without a key says false; null means the spending limit stops it.
export async function aiReady() {
  try {
    const res = await fetch(URL_PATH, { signal: AbortSignal.timeout(8000) });
    const state = res.ok ? await res.json() : null;
    if (state?.ready === true) return SERVICES[state.service] || true;
    return state?.reason ? null : false;
  } catch { return false; }
}

// `probe` names the yes/no question she was just asked, so a reply in any words can be read.
export async function understand(task, text, asked = false, probe = '') {
  const said = hideNumbers(text).trim();
  if (!said) return null;
  try {
    const res = await fetch(URL_PATH, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, text: said, asked, probe }), signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return null;
    const { result } = await res.json();
    if (!result) return null;
    // Checked again here, in the app's own field names.
    return task === 'story'
      ? validStory({ amount_rupees: result.amount, scam_type: result.scam, same_payment_answer: result.answer, yes_no_answer: result.reply }, said)
      : validCheck({ is_scam: result.scam, reason: result.reason });
  } catch { return null; }
}
