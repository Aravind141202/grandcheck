// Plain words for a message: why it looks like a trick, or what an ordinary bank message says.
// Rules only. It says what the message says, never that the message is true.
import { parseBankSms } from './parse.js';
import { mentionsApk } from './safety.js';

const failed = (r, rule) => r.trace.some(t => t.rule === rule && t.status !== 'pass');
// Checked in this order; the first that applies is the one she hears.
const WHY = [
  [r => !!r.flags.forwarding, 'இது உங்கள் அழைப்புகளை வேறு எண்ணுக்குத் திருப்பும் சூழ்ச்சி. OTP அழைப்பும் அவர்களுக்குப் போகும்.', 'This trick forwards your calls to a stranger, including OTP calls.'],
  [(r, text) => r.flags.installed || mentionsApk(text), 'ஒரு பைலை இன்ஸ்டால் செய்ய வைக்கப் பார்க்கிறார்கள். அது உங்கள் செய்திகளையும் OTP-ஐயும் படிக்கும்.', 'They want you to install a file. It can read your messages and OTPs.'],
  [r => failed(r, 'Family member in trouble'), 'குடும்பத்தினர் ஆபத்தில் என்று சொல்கிறார்கள். குரலைப் போலியாக்க முடியும். துண்டித்து, உங்களுக்குத் தெரிந்த எண்ணில் அழையுங்கள்.', 'It says your family is in trouble. Voices can be faked. Hang up and call them on the number you know.'],
  [r => failed(r, 'Claims police, CBI or arrest'), 'போலீஸ் போல நடிக்கிறார்கள். போலீஸ் அழைப்பில் கைது செய்யாது, பணமும் கேட்காது.', 'They act like the police. Police never arrest or collect money over a call or message.'],
  [r => failed(r, 'Asks for OTP / PIN / KYC / app install'), 'ரகசிய எண்ணைக் கேட்கிறார்கள் அல்லது ஆப் போடச் சொல்கிறார்கள். உண்மையான வங்கி OTP, PIN கேட்காது.', 'They want a secret code or an app installed. A real bank never asks for your OTP or PIN.'],
  [r => failed(r, 'Offer or story that ends with you paying'), 'என்ன கதை சொன்னாலும், கடைசியில் நீங்கள் பணம் கட்ட வேண்டும். கட்டுவதற்கு முன் நிறுத்துங்கள்.', 'Whatever the story, it ends with you paying. Stop before you pay.'],
  [r => failed(r, 'Promises a prize'), 'நீங்கள் கலந்துகொள்ளாத பரிசு. உண்மையான பரிசுக்குக் கட்டணமோ OTP-யோ வேண்டாம்.', 'A prize you never entered for. A real prize needs no fee and no code.'],
  [r => failed(r, 'Asks you to send money to someone'), 'பணம் அனுப்பச் சொல்கிறார்கள். முதலில் தெரிந்த எண்ணில் குடும்பத்தினரிடம் கேளுங்கள்.', 'It asks you to send money. Ask family first, on a number you know.'],
  [r => failed(r, 'Life certificate or pension trick'), 'ஓய்வூதிய உயிர்ச் சான்றிதழை வங்கியில் அல்லது அதிகாரப்பூர்வ Jeevan Pramaan-ல் கொடுங்கள். அழைப்பவரிடம் அல்ல.', 'Give your pension life certificate at your bank or the official Jeevan Pramaan service, not to a caller or a link.'],
  [r => failed(r, 'Contains a risky link or app file'), 'லிங்க் அந்த நிறுவனத்தின் சொந்த முகவரி போல இல்லை. தொடாதீர்கள். அதிகாரப்பூர்வ ஆப்பைத் திறங்கள்.', 'The link does not look like the company\u2019s own. Do not tap it; open the official app.'],
  [r => failed(r, 'Urgent threat'), 'நீங்கள் யோசிக்கக் கூடாது என்று அவசரப்படுத்துகிறார்கள். நிறுத்தி, நிறுவனத்திடம் நீங்களே கேளுங்கள்.', 'They rush you so you will not check. Wait, and ask the company yourself.'],
  [r => failed(r, 'Asks you to keep it secret'), 'ரகசியமாக வைக்கச் சொல்கிறார்கள். குடும்பத்தினரிடம் சொல்லுங்கள்.', 'They want it kept secret. Tell your family.'],
  [r => failed(r, '"Bank" using an ordinary mobile number'), 'சாதாரண மொபைல் எண்ணிலிருந்து "வங்கி". கார்டு அல்லது பாஸ்புக்கில் உள்ள எண்ணில் அழையுங்கள்.', 'A "bank" on an ordinary mobile number. Call the number on your card or passbook.'],
  [r => !!r.flags.pinTip, 'UPI PIN பணம் அனுப்ப மட்டுமே. பணம் வாங்க PIN தேவையில்லை.', 'Your UPI PIN is only for sending money. You never need it to receive money.'],
];

const CODE_SMS = /\botp\b|one[- ]time (?:password|code)|verification code|ஓடிபி|ओटीपी/i;
const two = n => String(n).padStart(2, '0');

// Returns { kind: 'trick' | 'debit' | 'credit' | 'code', ta, en } or null when there is nothing sure to say.
export function explainMessage(text, sender, result) {
  if (result.verdict === 'HIGH_RISK' || result.verdict === 'WARNING') {
    const why = WHY.find(([applies]) => applies(result, text));
    return why ? { kind: 'trick', ta: why[1], en: why[2] } : null;
  }
  if (CODE_SMS.test(text)) return { kind: 'code', ta: 'இது ஒருமுறை பயன்படுத்தும் ரகசிய எண். வங்கியிலிருந்து என்று சொன்னாலும் யாரிடமும் சொல்லாதீர்கள்.', en: 'This is a one-time secret code. Tell it to nobody, even someone who says they are from the bank.' };
  const s = parseBankSms(text, sender);
  // Only a message that reads like a bank's own: money moved, with an account or reference number.
  if (!s.amount || !(s.isDebit || s.isCredit) || !(s.acctLast || s.utr)) return null;
  const day = s.date ? `${s.date.d}/${s.date.m}` : '';
  const time = s.time ? `${two(s.time.h)}:${two(s.time.min)}` : '';
  const bankTa = s.bank ? `${s.bank.name} ` : '';
  if (s.isCredit) return { kind: 'credit',
    ta: `இந்தச் செய்தியின்படி, உங்கள் ${bankTa}கணக்கில் ${s.amount} ரூபாய் வந்தது. வங்கி ஆப்பில் சரிபாருங்கள். "தவறாக அனுப்பிவிட்டேன், திருப்பி அனுப்புங்கள்" என்று யாராவது கேட்டால் அனுப்பாதீர்கள்; வங்கியிடம் கேளுங்கள்.`,
    en: `This message says ${s.amount} rupees came into your ${s.bank ? `${s.bank.name} ` : ''}account. Check your bank app. If someone says they sent it by mistake and asks for it back, do not send it; ask your bank.` };
  return { kind: 'debit',
    ta: `இந்தச் செய்தியின்படி, ${day ? `${day} அன்று ` : ''}${time ? `${time} மணிக்கு ` : ''}உங்கள் ${bankTa}கணக்கிலிருந்து ${s.amount} ரூபாய் போனது${s.payee ? ` (${s.payee})` : ''}. இதை நீங்கள் அனுப்பவில்லை என்றால், உடனே 1930-க்கும் வங்கிக்கும் அழையுங்கள்.`,
    en: `This message says ${s.amount} rupees left your ${s.bank ? `${s.bank.name} ` : ''}account${day ? ` on ${day}` : ''}${time ? ` at ${time}` : ''}${s.payee ? `, to ${s.payee}` : ''}. If you did not make this payment, call 1930 and your bank now.` };
}

// Fixed lines for the AI second opinion. The AI picks a reason; it never writes what she hears.
export const AI_WHY = {
  police_threat: { ta: 'காவல்துறை அல்லது அதிகாரி என்று மிரட்டுவது போல் உள்ளது. காவல்துறை போனில் பணம் கேட்காது.', en: 'It sounds like someone posing as police or an official. Police do not demand money by phone.' },
  otp_or_pin: { ta: 'ரகசிய எண் அல்லது OTP கேட்பது போல் உள்ளது. யாரிடமும் சொல்லாதீர்கள்.', en: 'It seems to ask for a code or PIN. Never share it.' },
  pay_first: { ta: 'பணம் கட்டச் சொல்கிறார்கள். அனுப்பும் முன் குடும்பத்தினரிடம் கேளுங்கள்.', en: 'It asks you to pay. Ask family before sending anything.' },
  family_emergency: { ta: 'குடும்பத்தினர் ஆபத்தில் என்று சொல்வது போல் உள்ளது. உங்களுக்குத் தெரிந்த எண்ணில் அழையுங்கள்.', en: 'It seems to claim a relative is in trouble. Call them on the number you know.' },
  link_or_app: { ta: 'லிங்க் அல்லது ஆப் மூலம் ஏமாற்ற முயல்வது போல் உள்ளது. தொடாதீர்கள்.', en: 'It pushes a link or an app. Do not open or install it.' },
  prize_or_job: { ta: 'பரிசு அல்லது எளிய வேலை என்று ஆசை காட்டுவது போல் உள்ளது.', en: 'It dangles a prize or an easy job.' },
  investment: { ta: 'அதிக லாபம் என்று பணம் கேட்பது போல் உள்ளது.', en: 'It promises easy profit to get your money.' },
  other: { ta: 'இதில் மோசடி அறிகுறிகள் இருப்பது போல் தெரிகிறது. குடும்பத்தினரிடம் கேளுங்கள்.', en: 'This may be a scam. Ask family first.' },
};
