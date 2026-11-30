// Scam signals that need their own advice: call forwarding, app files, AutoPay, UPI PIN,
// "family member in trouble" calls, and offers that end with her paying. Plain rules, no AI.
// Works on pasted messages and on her spoken description, in English, Tamil, Hindi or a mix.
import { wordsToDigits } from './parse.js';

const lower = t => String(t || '').toLowerCase().replace(/़/g, '');

// "Never dial *401#" or "OTP யாரிடமும் சொல்லாதீர்கள்" is a warning, not a request. Take those out
// before looking for requests. "...but send your OTP" still counts.
export function stripWarnings(text) {
  return lower(text)
    .replace(/(do not|don't|never|dont|will not|won't)\s+(ever\s+)?(ask|asks|share|tell|give|disclose|dial|install|download)(?:(?!\bbut\b|\bsend\b)[^.!;])*/g, ' ')
    .replace(/if (anyone|someone|somebody) asks[^.!;,]*/g, ' ')
    // A Tamil or Hindi "do not" clause is a warning only when it protects something. "Do not tell
    // anyone" inside a threat is the opposite, so the rest of that sentence must stay.
    .replace(/[^.!?,;]*(சொல்லாத|சொல்லாதீ|சொல்ல வேண்டாம்|பகிராத|பகிர வேண்டாம்|அனுப்பாத|அனுப்ப வேண்டாம்|கேட்க மாட்ட|கேட்பதில்லை|கேட்காது)[^.!?;]*/g, warningOnly)
    .replace(/[^.!?,;।]*(न बताएं|न बताये|न बताए|मत बता|ना बताएं|साझा न करें|शेयर न करें|न भेजें|मत भेज|नहीं मांग|नहीं पूछ)[^.!?;।]*/g, warningOnly);
}
const PROTECTED = /otp|\bpin\b|cvv|password|kyc|\*\d|link|\bapp\b|apk|card|ஓடிபி|பின்|கடவுச்|கார்டு|ரகசிய|லிங்க்|ஆப்|பணம்|விவர|ओटीपी|पिन|पासवर्ड|लिंक|पैसे|पैसा|जानकारी/;
const JUST_SENT = /otp|\bpin\b|cvv|password|ஓடிபி|பின் |ओटीपी|पिन/; // "Your OTP is … . Tell nobody."
const warningOnly = (clause, word, at, whole) => (PROTECTED.test(clause) || JUST_SENT.test(whole.slice(Math.max(0, at - 90), at)) ? ' ' : clause);

// *21*, *401*, *61*, *67* send her calls (and call-back OTPs) to someone else.
export function forwardingCode(text) {
  const t = wordsToDigits(stripWarnings(text))
    .replace(/(?<![a-z])star(?![a-z])|ஸ்டார்|स्टार/g, '*')
    .replace(/\*\s+/g, '*').replace(/\s+(?=[*#])/g, '')
    .replace(/(\d)\s+(?=\d)/g, '$1');
  const m = t.match(/\*{1,2}(401)(?!\d)|\*{1,2}(401)(?=[6-9]\d{9})|\*{1,2}(21|61|67)[*#]/) ||
    t.match(/(?:dial|டயல்|डायल)[^.!?\d]{0,25}(?<!\d)(401)(?!\d)|(?<!\d)(401)(?!\d)[^.!?\d]{0,25}(?:dial|டயல்|डायल)/);
  return m ? `*${m.slice(1).find(Boolean)}` : null;
}

const FILE_CONTEXT = /\bapk\b|\.apk|\bfile\b|whatsapp|watsapp|\blink\b|பைல்|ஃபைல்|வாட்ஸ்|फाइल|व्हाट्स/;
const DID_INSTALL = /\b(i|i have|i've|ive|we)\s+(?:\w+\s+){0,2}(installed|downloaded)\b|(install|download|இன்ஸ்டால்|டவுன்லோட்)\s*(panniten|pannitten|pannitaen|pannen|பண்ணிட்டேன்|பண்ணிட்டன்|பண்ணேன்|செய்துவிட்டேன்)|(इंस्टॉल|इनस्टॉल|डाउनलोड)\s*कर\s*(लिया|दिया)/;
export const installedFile = text => { const t = lower(text); return DID_INSTALL.test(t) && FILE_CONTEXT.test(t); };
export const mentionsApk = text => /\.apk\b|\bapk\b/.test(stripWarnings(text));

export const mentionsAutoPay = text => /auto\s?-?pay|e-?mandate|\bmandate\b|ஆட்டோ ?பே|ऑटो ?पे/.test(lower(text));
// She is being told that a PIN is needed to get money. It never is.
export const pinToReceive = text => /\bpin\b[^.!?]{0,40}\b(receive|claim|get)\b|\b(receive|claim|get)\b[^.!?]{0,60}\bpin\b|பணம் (வர|பெற)[^.!?]{0,30}(pin|பின்)/.test(lower(text));

const RELATIVE = /\b(grand(son|daughter|pa|ma|child|father|mother)|son|daughter|mom|mum|mummy|mommy|daddy|dad|uncle|aunty|nephew|niece|beta|paati|patti|thatha|amma|appa|peran|pethi|paiyan|magan|magal)\b|பேரன்|பேத்தி|மகன்|மகள்|பையன்|பொண்ணு|அம்மா|அப்பா|தாத்தா|பாட்டி|पोता|पोती|बेटा|बेटे|बेटी|नाती/;
const MONEY = /send (me )?(rs\.? ?)?\d{3,}|\bupi\b|money|rupees|\brs\b|₹|gpay|phonepe|paytm|\bpay\b|transfer|\bcash\b|amount|பணம்|ரூபாய்|\bpanam\b|पैसे|पैसा|रुपय|\bpaise\b/;
const TROUBLE = /accident|hospital|police|\bjail\b|arrest|kidnap|emergency|operation|surgery|aspathiri|விபத்து|ஆக்சிடென்ட்|ஆஸ்பத்திரி|ஹாஸ்பிடல்|மருத்துவமனை|போலீஸ்|एक्सीडेंट|एक्सिडेंट|अस्पताल|हॉस्पिटल|पुलिस/;
// A hospital alone is everyday life; it counts when someone is reporting it or it is urgent.
const HOSPITAL = /hospital|aspathiri|ஆஸ்பத்திரி|ஹாஸ்பிடல்|மருத்துவமனை|अस्पताल|हॉस्पिटल/g;
const REPORTED = /called|calling|saying|says|someone|admitted|urgent|சொல்|அனுமதி|कह|भर्ती/;
const NEW_NUMBER = /new number|lost (my )?phone|pudhu number|புது (நம்பர்|எண்|போன்)|புதிய எண்|नया नंबर/;
const SECRECY = /do not tell|don't tell|dont tell|keep (it|this) (a )?secret|யாரிடமும் சொல்லாத|கிட்ட(யும்)? ?சொல்லாத|கிட்ட(யும்)? ?சொல்ல வேண்டாம்|किसी को मत|मत बताना/;
const URGENT = /urgent|immediately|right now|உடனே|அவசர|तुरंत|जल्दी|seekiram/;

export const asksSecrecy = text => SECRECY.test(lower(text));
// 'high': a relative, money, and a reason to hurry or hide. 'warn': a relative in trouble.
export function familyCall(text) {
  const t = lower(text);
  if (!RELATIVE.test(t)) return null;
  const serious = TROUBLE.test(t.replace(HOSPITAL, ' ')) || NEW_NUMBER.test(t);
  const trouble = serious || (TROUBLE.test(t) && (REPORTED.test(t) || MONEY.test(t)));
  if (MONEY.test(stripWarnings(text)) && (trouble || SECRECY.test(t) || URGENT.test(t))) return 'high';
  return trouble ? 'warn' : null;
}

// Offers and stories that end with her paying.
export function payFirstTrick(text) {
  const t = lower(text);
  const ask = stripWarnings(text);
  if (/(guaranteed|assured|sure[- ]?shot)[^.!?]{0,20}profit|(guaranteed|assured)[^.!?]{0,40}returns?[^.!?]{0,30}(daily|weekly|every (day|week|month)|per (day|week|month))|double your money|(whatsapp|telegram|vip)[^.!?]{0,30}(stock|trading|crypto|investment|ipo)[^.!?]{0,15}group|(உத்தரவாத|நிச்சய)[^.!?]{0,20}லாபம்|गारंटी[^.!?]{0,20}मुनाफ/.test(t)) return 'Promises sure profit from an investment';
  const earn = /(earn|salary|income|sambaadhi|சம்பாதி|कमा)[^.!?]{0,40}(daily|per day|a day|every day|தினமும்|रोज)|(daily|per day|தினமும்|रोज)[^.!?]{0,40}(earn|sambaadhi|சம்பாதி|कमा)/.test(t);
  const task = /lik(e|ing) (youtube )?videos|rating (hotels|movies|products)|part[- ]?time (job|work)|simple tasks?|work from home/.test(t);
  if ((earn && /rs|₹|inr|\d{3,}|ரூபாய்|रुपय/.test(t)) || (task && /earn|salary|income|telegram|whatsapp|rs\.?\s?\d|₹/.test(t))) return 'Easy job or task that pays every day';
  // Scanning a QR code sends money; it never receives it.
  if (/(scan|ஸ்கேன்)[^.!?]{0,30}\bqr\b|\bqr\b[^.!?]{0,30}(scan|ஸ்கேன்)/.test(t) && /i will (send|pay)|to (receive|get)|receive (the )?money/.test(t)) return 'Scan a QR code to "receive" money';
  if (/(\d+|two|three|ten) ?(x|times) (return|profit)/.test(t)) return 'Promises money that multiplies in days';
  // A threat to share pictures unless she pays.
  if (/(video|photo|picture)s?\b[\s\S]{0,80}\b(pay|send money)\b[\s\S]{0,60}\b(send|share|post|leak|upload)/.test(t)) return 'Blackmail: pay, or pictures get shared';
  if (/(you (have )?won|selected for|congratulations|winner)[\s\S]{0,100}\bpay\b/.test(ask) && /lakh|crore|reward|prize|gift|lottery|rs\.?\s?\d|₹/.test(t)) return 'A prize that asks you to pay first';
  const fee = /(pay|send|deposit|transfer)[^!?]{0,40}(fee|charges?|\btax\b|\bgst\b|deposit)|(fee|charges?)[^.!?]{0,30}to (receive|release|claim|get|unlock)/.test(ask);
  if (fee && /loan|prize|lottery|parcel|refund|reward|winning|subsidy|\bjob\b|cashback|gift/.test(t) && /to (receive|release|claim|get|unlock|process)|pre[- ]?approved|without documents/.test(t)) return 'Asks for a fee before you get a loan, prize or parcel';
  if (/by mistake|wrongly|accidentally|mistakenly|thappa|thavarudhala|தவறுதலாக|தவறாக|गलती से/.test(t) && /return|send (it )?back|pay back|transfer back|refund|please send|thiruppi|திருப்பி|वापस|lauta/.test(t)) return '"Sent by mistake, send it back"';
  return null;
}

// Links that borrow a known name but are not that company's address.
const OFFICIAL = ['gov.in', 'nic.in', 'bank.in', 'sbi.co.in', 'hdfcbank.com', 'icicibank.com', 'axisbank.com', 'kotak.com', 'iob.in', 'canarabank.com', 'pnbindia.in', 'paytm.com', 'phonepe.com', 'amazon.in', 'amazon.com', 'flipkart.com', 'jio.com', 'airtel.in', 'bsnl.co.in', 'dhl.com', 'fedex.com', 'bluedart.com', 'npci.org.in', 'rbi.org.in', 'netflix.com'];
const BRAND = /netflix|parivahan|echallan|indiapost|india-post|sbi|hdfc|icici|axis|kotak|paytm|phonepe|gpay|fastag|incometax|aadhaa?r|uidai|bsnl|\bjio|airtel|amazon|flipkart|dhl|fedex|bluedart|npci|epfo|pension|jeevan|electricity|tneb|tangedco/;
export function links(text) {
  const found = [...lower(text).matchAll(/(?<![@\w.-])(?:https?:\/\/)?((?:[a-z0-9-]+\.)+(?:com|in|net|org|info|xyz|top|click|cc|co|online|site|live|shop|app|link|me|ly))(?![\w-])/g)].map(m => m[1]);
  const unofficial = found.filter(h => !OFFICIAL.some(d => h === d || h.endsWith(`.${d}`)));
  return { all: found, unofficial, lookalike: unofficial.find(h => BRAND.test(h)) || null };
}

export const lifeCertificate = text => /life certificate|jeevan ?pramaan|(உயிர்|ஆயுள்|வாழ்நாள்) சான்றிதழ்|जीवन प्रमाण|pension[^.!?]{0,30}(stop|verif|update|block|suspend)/.test(lower(text));

// Which advice cards belong to this text.
export const safetyFlags = text => ({
  forwarding: forwardingCode(text), installed: installedFile(text), relative: familyCall(text),
  autopay: mentionsAutoPay(text), pinTip: pinToReceive(text) || mentionsAutoPay(text),
});

// Every card's words, Tamil and English.
export const ADVICE = {
  forwarding: { cls: 'alert', ta: 'அழைப்பு திருப்பும் மோசடி. அந்த எண்ணை டயல் செய்யாதீர்கள்.', en: 'Call-forwarding trap. Do not dial that code.',
    code: '##002#', steps: [
      { ta: 'ஏற்கனவே டயல் செய்திருந்தால், போனின் அழைப்புத் திரையில் ##002# என்று டயல் செய்யுங்கள்.', en: 'If you already dialled it, open your phone’s call screen and dial ##002#.' },
      { ta: 'போன் அமைப்புகளில் Call forwarding அணைந்திருக்கிறதா என்று பாருங்கள், அல்லது உங்கள் மொபைல் நிறுவனத்திடம் கேளுங்கள்.', en: 'Check that call forwarding is off in your phone settings, or ask your mobile company.' },
      { ta: 'பணம் போயிருந்தால் 1930-க்கு அழையுங்கள்.', en: 'If money has gone, call 1930.' },
    ] },
  installed: { cls: 'alert', ta: 'வாட்ஸ்அப் பைலை இன்ஸ்டால் செய்துவிட்டீர்களா? இதைச் செய்யுங்கள்.', en: 'Installed a file from WhatsApp? Do this now.',
    steps: [
      { ta: 'மொபைல் டேட்டாவையும் Wi-Fi-யையும் அணையுங்கள்.', en: 'Turn off mobile data and Wi-Fi.' },
      { ta: 'போனை ரீசெட் செய்யாதீர்கள். ஆதாரம் அழிந்துவிடும்.', en: 'Do not reset the phone. That erases the evidence.' },
      { ta: 'வேறொரு போனிலிருந்து 1930-க்கும் உங்கள் வங்கிக்கும் அழையுங்கள்.', en: 'From another phone, call 1930 and your bank.' },
    ] },
  relative: { cls: 'alert', ta: 'குடும்ப ரகசியச் சொல்லைக் கேளுங்கள். நீங்கள் முதலில் சொல்லாதீர்கள்.', en: 'Ask for the family code word. Do not say it first.',
    steps: [{ ta: 'அந்த அழைப்பைத் துண்டித்து, உங்களுக்குத் தெரிந்த எண்ணில் அவர்களை அழையுங்கள்.', en: 'Hang up and call them on the number you already know.' }] },
  autopay: { cls: 'warn', ta: 'உங்கள் UPI ஆப்பில் இந்த AutoPay-ஐ ரத்து செய்யுங்கள்.', en: 'Cancel this AutoPay in your UPI app.',
    steps: [{ ta: 'UPI ஆப்பில் AutoPay அல்லது Mandate என்ற பகுதியைத் திறக்கவும்.', en: 'Open the part of your UPI app called AutoPay or Mandates.' }] },
  pinTip: { cls: 'warn', ta: 'UPI PIN பணம் அனுப்ப மட்டுமே. பணம் பெற ஒருபோதும் தேவையில்லை.', en: 'Your UPI PIN is only for sending money, never for receiving.', steps: [] },
};
