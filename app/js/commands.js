// Short spoken commands and yes/no answers, in Tamil, Tanglish, English and Hindi.
// Only a whole short utterance counts, so a story that happens to contain "stop" or "call" is never taken as an order.

const POLITE = /(?<=^| )(please|pls|kindly|ப்ளீஸ்|தயவுசெய்து|தயவு செய்து|கொஞ்சம்|konjam|ज़रा|जरा|कृपया)(?= |$)/g;

export function plain(text) {
  return String(text || '').toLowerCase().replace(/़/g, '')
    .replace(/['‘’]/g, '').replace(/[.,!?।"“”]/g, ' ').replace(/\s+/g, ' ')
    .trim().replace(POLITE, ' ').replace(/\s+/g, ' ').trim();
}

const whole = patterns => new RegExp(`^(?:${patterns})$`);

const COMMANDS = [
  ['stop', whole('stop|stop it|stop talking|be quiet|quiet|enough|நிறுத்து|நிறுத்துங்க|நிறுத்துங்கள்|போதும்|பேசாதே|niruthu|nirutthu|podhum|pothum|बस|रुको|रुकिए|चुप|ruko|bas')],
  ['repeat', whole('repeat|repeat that|say (?:that |it )?again|again|once more|pardon|what did you say|(?:மறுபடியும்|மீண்டும்|திரும்ப|இன்னொரு தடவை|இன்னொரு முறை)(?: சொல்லு| சொல்லுங்க| சொல்லுங்கள்)?|என்ன சொன்னீங்க|marubadiyum(?: sollunga)?|thirumba(?: sollu| sollunga)?|फिर से(?: बोलो| बोलिए| कहिए)?|दोबारा(?: बोलो| बोलिए)?|phir se(?: bolo| boliye)?|dobara')],
  ['next', whole('next|next one|go on|continue|அடுத்தது|அடுத்து|நெக்ஸ்ட்|தொடருங்கள்|aduthathu|aduthu|अगला|आगे|agla|aage')],
  ['back', whole('back|go back|previous|previous one|முந்தையது|பின்னால்|பின்னாடி|பேக்|munnadi|pinnadi|पीछे|पिछला|pichhe|peeche|pichla')],
  ['close', whole('close|close it|exit|finish|finished|மூடு|மூடுங்க|மூடுங்கள்|முடிஞ்சது|moodu|बंद करो|बंद|band karo')],
  ['details', whole('(?:show |open |read )?(?:my |the )?(?:details|call details|call sheet)|(?:என் |எனது )?(?:விவரங்கள்|விவரம்|விவரங்களை)(?: காட்டு| காட்டுங்க| காட்டுங்கள்| படி| படிங்க| சொல்லு| சொல்லுங்க)?|vivaram(?: kaattu| sollu| sollunga)?|विवरण(?: दिखाओ| बताओ)?|जानकारी दिखाओ|vivaran(?: dikhao)?')],
  ['check', whole('is (?:this|it) real|is (?:this|it) true|is (?:this|it) (?:a )?(?:scam|fake)|check (?:this |a |the )?(?:message|call)|இது உண்மையா|இது நிஜமா|இது மோசடியா|(?:இந்த )?மெசேஜ் (?:செக்|சரிபார்)(?: பண்ணு| பண்ணுங்க| செய்)?|idhu unmaiya|ithu unmaiya|idhu nijama|क्या यह सच है|ये सच है(?: क्या)?|yeh sach hai(?: kya)?')],
  ['cheated', whole('i (?:have )?(?:been cheated|lost (?:my )?money|already paid)|i was cheated|(?:ஏற்கனவே )?பணம் (?:அனுப்பிட்டேன்|அனுப்பிவிட்டேன்)|நான் ஏமாந்தேன்|ஏமாந்துட்டேன்|ஏமாந்தேன்|பணம் போய்விட்டது|பணம் போச்சு|emandhutten|panam pochu|मेरे साथ धोखा हुआ|धोखा हुआ|dhokha hua')],
  ['call', whole('call (?:1930|nineteen thirty|the police|police|helpline)|(?:1930|ஹெல்ப்லைன்)(?:-?க்கு)? ?(?:கால் பண்ணு|கால் பண்ணுங்க|அழை|அழையுங்கள்|போன் பண்ணு|போன் பண்ணுங்க)|1930 call (?:pannu|pannunga)|1930 (?:पर )?(?:कॉल करो|फोन करो)')],
  ['family', whole('(?:tell|call|message|inform) (?:my )?(?:family|son|daughter)|(?:குடும்பத்துக்கு|குடும்பத்தினருக்கு|பையனுக்கு|மகனுக்கு|மகளுக்கு) ?(?:சொல்லு|சொல்லுங்க|சொல்லுங்கள்|தெரியப்படுத்து|மெசேஜ் அனுப்பு)|kudumbathuku sollu(?:nga)?|(?:परिवार|घर वालों) को (?:बताओ|बताइए)')],
  ['help', whole('help|what can i say|what can you do|options|உதவி|என்ன சொல்லலாம்|udhavi|enna sollalam|मदद|madad')],
];

export function command(text) {
  const t = plain(text);
  if (!t || t.split(' ').length > 6) return null;
  return COMMANDS.find(([, pattern]) => pattern.test(t))?.[0] || null;
}

// "Yes", "no" or "not sure" as a short answer. "Not sure" is checked first, then "no", so "not yes" is never "yes".
const UNSURE = /not sure|no idea|do ?n[o']?t know|don t know|can ?t remember|maybe|theriya|therila|தெரியல|தெரியவில்லை|தெரியாது|ஞாபகம் இல்ல|पता नही|याद नही|pata nahi|शायद/;
const NO = /^(?:no|nope|nah|not|never|they did ?n[o']?t|did not|illa|illai|illaye|இல்ல|இல்லை|இல்லே|அப்படி(?:யெல்லாம்)? (?:எதுவும் )?(?:இல்ல|சொல்லல|கேக்கல)|கிடையாது|नही|नहीं|ना |nahi|nahin)(?![a-z])/;
const NOT_DONE = /(?:கேக்கல|கேட்கல|கேட்கவில்லை|சொல்லல|சொல்லவில்லை|kekkala|sollala|नही पूछा|नही कहा)/;
const YES = /^(?:(?:yes|yeah|yep|yup|correct|right|true|they did|he did|she did|aama|aamaa|aamam|ama|haan|haa|ha ji)(?![a-z])|ஆமா|ஆம்(?= |$)|ஹான்|हां|हाँ|जी हां|जी हाँ|हा(?= |$))/;
// "கேட்டாங்க" (they asked) counts only as a very short reply; in a longer sentence it is part of a story.
const DID = /(?:கேட்டாங்க|கேட்டார்|சொன்னாங்க|சொன்னார்|kettaanga|kettanga|sonnaanga|sonnanga)$/;

export function yesNo(text) {
  const t = plain(text);
  const words = t ? t.split(' ').length : 0;
  if (!words || words > 6) return null;
  if (UNSURE.test(t)) return 'unsure';
  if (NO.test(t) || (words <= 4 && NOT_DONE.test(t))) return 'no';
  if (YES.test(t) || (words <= 3 && DID.test(t))) return 'yes';
  return null;
}
