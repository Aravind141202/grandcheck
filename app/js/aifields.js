// What the AI may report, and the checks every answer must pass before the app uses it.
// The app and the server share this file. The AI only fills these fields; rules decide what happens.
import { maskSecrets } from './parse.js';

export const SCAM_IDS = ['digital_arrest', 'kyc', 'investment', 'otp', 'customer_care', 'job', 'lottery', 'relative'];
export const ANSWERS = ['same', 'another', 'unsure'];
export const REASONS = ['police_threat', 'otp_or_pin', 'pay_first', 'family_emergency', 'link_or_app', 'prize_or_job', 'investment', 'other', 'none'];
export const MAX_TEXT = 600;

// OTPs and PINs, long numbers (phone, account, reference) and payment IDs never leave the phone.
export function hideNumbers(text) {
  return maskSecrets(String(text || ''))
    .replace(/[\w.\-]+@[a-z][\w.]*/gi, '[id]')
    .replace(/\d(?:[\s-]?\d){8,}/g, '[long number]')
    .slice(0, MAX_TEXT);
}

// An amount is believed only when she actually said a number.
const NUMBER_SAID = /\d|ஆயிர|யிரம்|லட்ச|லக்ஷ|நூறு|கோடி|பத்து|thousand|lakh|hundred|crore|aayiram|ayiram|laksham|latcham|hazar|hazaar|हज़ार|हजार|लाख|सौ|\bgrand\b|\b(ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b|ரூபாய்|pathu/i;

export function validStory(raw, said) {
  const reply = ['yes', 'no', 'unsure'].includes(raw?.yes_no_answer) ? raw.yes_no_answer : null;
  const n = raw?.amount_rupees;
  return {
    amount: Number.isInteger(n) && n >= 100 && n <= 1e8 && NUMBER_SAID.test(said) ? n : null,
    scam: SCAM_IDS.includes(raw?.scam_type) ? raw.scam_type : null,
    answer: ANSWERS.includes(raw?.same_payment_answer) ? raw.same_payment_answer : null,
    reply,
  };
}

export function validCheck(raw) {
  const scam = raw?.is_scam === true;
  return { scam, reason: !scam ? 'none' : REASONS.includes(raw.reason) && raw.reason !== 'none' ? raw.reason : 'other' };
}
