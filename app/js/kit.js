// The action kit: 1930 call cards, the bank notice, the family message. All built by rules.
import { chunkDigits } from './parse.js';
import { payments, totalAmount, narrative, amountUnconfirmed } from './rules.js';
import { progress } from './progress.js';

export const inr = n => `₹${Number(n).toLocaleString('en-IN')}`;
// "4321" -> "4 3 2 1" so speech reads each digit.
export const spell = (digits, size = 4) => chunkDigits(digits, size).map(g => g.split('').join(' ')).join(', ');

// One detail per screen, in the order the 1930 operator is likely to need them.
export function copilotCards(c) {
  const cards = [];
  const add = (ta, en, lines, sayEn, sayTa) => cards.push({ ta, en, lines, say: { en: `${en}. ${sayEn}`, ta: `${ta}. ${sayTa ?? sayEn}` } });
  const list = payments(c);
  list.forEach((p, i) => {
    const n = list.length > 1 ? ` ${i + 1}` : '';
    // What is not settled is said on the card itself, so she does not state it as certain.
    const doubt = p.spokenOnly ? { en: 'Spoken only, no SMS yet', ta: 'பேச்சில் சொன்னது, SMS இன்னும் இல்லை' }
      : i === 0 && amountUnconfirmed(c) ? { en: `Not confirmed. You also said ${inr(c.mismatch.spoken)}`, ta: `உறுதி செய்யப்படவில்லை. நீங்கள் ${inr(c.mismatch.spoken)} என்றும் சொன்னீர்கள்` } : null;
    if (p.amount) add(`தொகை${n}`, `Amount${n}`, [inr(p.amount), doubt?.en].filter(Boolean), `${p.amount} rupees${doubt ? `. ${doubt.en}` : ''}`, `${p.amount} ரூபாய்${doubt ? `. ${doubt.ta}` : ''}`);
    if (p.utr) add(`UTR எண்${n}`, `UTR number${n}`, [chunkDigits(p.utr).join(' · ')], spell(p.utr));
  });
  if (c.bank) add('உங்கள் வங்கி', 'Your bank', [c.bank.name, c.acctLast ? `Account XX${c.acctLast}` : ''].filter(Boolean),
    `${c.bank.name}${c.acctLast ? `, account ending ${spell(c.acctLast)}` : ''}`);
  if (c.suspectPhone) add('மோசடி செய்தவர் எண்', 'Scammer phone', [chunkDigits(c.suspectPhone, 5).join(' · ')], spell(c.suspectPhone, 5));
  if (c.vpa) add('பணம் சென்ற UPI ID', 'UPI ID that received the money', [c.vpa], c.vpa.split('').join(' '));
  if (c.when && c.timeKnown) {
    const t = new Date(c.when).toLocaleString('en-IN', { dateStyle: 'long', timeStyle: 'short' });
    add('பணம் போன நேரம்', 'Time of payment', [t], t);
  }
  if (c.scam) add('என்ன நடந்தது', 'What happened', [c.scam.label], c.scam.label, c.scam.ta);
  return cards;
}

export function bankNotice(c, now = Date.now()) {
  const list = payments(c);
  const utrs = list.map(p => p.utr).filter(Boolean);
  const subject = `FRAUD REPORT - ${utrs.length ? `UTR ${utrs.join(', ')}` : 'unrecognised or scam payment'} - request immediate dispute and freeze`;
  const body = [
    `To: Fraud / Customer Care Team, ${c.bank ? c.bank.name : '[your bank]'}`,
    `Reported on: ${new Date(now).toLocaleString('en-IN', { dateStyle: 'long', timeStyle: 'medium' })}`,
    '',
    `I am reporting a fraud involving my account${c.acctLast ? ` ending XX${c.acctLast}` : ''}.`,
    '',
    ...list.map((p, i) => `${i + 1}. ${p.amount ? inr(p.amount) : 'Amount not known'}${p.utr ? ` | UTR ${p.utr}` : ''}${p.vpa ? ` | to ${p.vpa}` : ''}${p.when ? ` | ${new Date(p.when).toLocaleDateString('en-IN')}` : ''}`),
    list.length > 1 ? `Total: ${inr(totalAmount(c))}` : '',
    '',
    amountUnconfirmed(c) ? `Note: the amount is not yet confirmed. The bank SMS shows ${inr(c.mismatch.sms)}; I also mentioned ${inr(c.mismatch.spoken)}.` : '',
    `What happened: ${narrative(c)}`,
    `Cyber helpline 1930 / portal acknowledgement number: ${c.ack || '[will share after calling 1930]'}`,
    '',
    'I request that you:',
    '1. Register a fraud dispute now and ask the receiving bank to freeze the funds.',
    '2. Block any further misuse of my account, cards and UPI.',
    '3. Where the transaction was not authorised by me, give a provisional (shadow) credit within 10 working days, as RBI customer-protection rules provide.',
    '4. Reply in writing with a complaint reference number.',
    '',
    'For unauthorised electronic transactions, RBI rules place the burden of proving customer liability on the bank.',
    '',
    'Name: ',
    'Registered mobile number: ',
  ].filter((line, i, a) => !(line === '' && a[i - 1] === '')).join('\n');
  return { subject, body };
}

export const mailtoLink = n => `mailto:?subject=${encodeURIComponent(n.subject)}&body=${encodeURIComponent(n.body)}`;

// For family: Tamil first, then English, so a parent at home and a child abroad read the same case.
export function familyMessage(c) {
  const list = payments(c);
  const utrs = list.map(p => p.utr).filter(Boolean).join(', ');
  const amount = list.length ? inr(totalAmount(c)) : '';
  const bank = c.bank?.name || '';
  const unsure = amountUnconfirmed(c);
  const { items, next } = progress(c, EVIDENCE.length);
  const done = items.filter(i => i.done);
  const ta = [
    'மோசடி எச்சரிக்கை. எனக்கு இப்போது உதவி தேவை.',
    amount ? `${amount} போனது${bank ? ` (${bank})` : ''}${unsure ? ', தொகை உறுதி செய்யப்படவில்லை' : ''}.` : '',
    utrs ? `UTR: ${utrs}.` : '',
    done.length ? `முடிந்தது: ${done.map(i => i.ta).join(', ')}.` : '',
    next ? `அடுத்தது: ${next.doTa}.` : '',
  ];
  const en = [
    'FRAUD ALERT. I need help now.',
    amount ? `${amount} lost${bank ? ` from ${bank}` : ''}${unsure ? ' (amount not confirmed)' : ''}.` : '',
    utrs ? `UTR: ${utrs}.` : '',
    c.scam ? `Scam: ${c.scam.label}.` : '',
    done.length ? `Done: ${done.map(i => i.en).join(', ')}.` : '',
    next ? `Next: please help me ${next.doEn}.` : '',
  ];
  return [ta, en].map(lines => lines.filter(Boolean).join(' ')).join('\n\n');
}
export const whatsappLink = text => `https://wa.me/?text=${encodeURIComponent(text)}`;

export const EVIDENCE = [
  'I will not delete the bank SMS, chats or call log',
  'Screenshot of the scammer’s number, profile and messages',
  'Screenshot of the payment in my UPI or bank app',
  'Noted the time of every call and payment',
];
export const EVIDENCE_TA = [
  'வங்கி SMS, உரையாடல்கள், அழைப்புப் பதிவை அழிக்க மாட்டேன்',
  'மோசடியாளரின் எண், விவரம், செய்திகளின் ஸ்கிரீன்ஷாட்',
  'UPI அல்லது வங்கி ஆப்பில் பணம் போனதன் ஸ்கிரீன்ஷாட்',
  'ஒவ்வொரு அழைப்பு மற்றும் பணத்தின் நேரத்தைக் குறித்தேன்',
];
export const SECOND_SCAM = {
  ta: '1930-ம் காவல்துறையும் கட்டணம் கேட்பதில்லை. பணத்தை மீட்டுத் தரக் கட்டணம் கேட்பவர் இன்னொரு மோசடிக்காரர்.',
  en: '1930 and the police never charge a fee. Anyone asking for a fee to recover your money is another scammer.',
};
