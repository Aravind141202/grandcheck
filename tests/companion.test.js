import test from 'node:test';
import assert from 'node:assert/strict';
import { spokenAmounts, spokenTime, detectBank, classifyStory } from '../app/js/parse.js';
import { newCase, applySms, applyStory, checkMessage, parseMismatchAnswer } from '../app/js/rules.js';
import { explainMessage } from '../app/js/explain.js';
import { progress, whatsLeft, asksWhatsLeft } from '../app/js/progress.js';
import { familyMessage } from '../app/js/kit.js';

test('Tamil amounts as people say them', () => {
  const cases = {
    'நாற்பத்தி எட்டாயிரம் அனுப்பிட்டேன்': 48000, 'நாப்பத்தி எட்டாயிரம் ரூபாய்': 48000, 'நாப்பத்தெட்டாயிரம்': 48000, 'நாற்பத்தெட்டாயிரம் போச்சு': 48000,
    'நாற்பத்தி ஏழாயிரத்து ஐநூறு': 47500, 'ஒன்றரை லட்சம் போச்சு': 150000, 'இரண்டரை லட்சம்': 250000, 'அம்பதாயிரம்': 50000,
    'இருபத்தைந்தாயிரம்': 25000, 'இருபத்தஞ்சாயிரம்': 25000, 'பதினஞ்சாயிரம்': 15000, 'பன்னிரண்டாயிரம்': 12000, 'அறுபதாயிரம்': 60000,
    'தொண்ணூறாயிரம்': 90000, 'ஆயிரத்து ஐநூறு ரூபாய்': 1500, 'ஆயிரம் ரூபாய் போச்சு': 1000, 'லட்சம் ரூபாய் போச்சு': 100000, 'அரை லட்சம்': 50000,
    'naapathi ettaayiram pochu': 48000, 'nalapathi ettu aayiram': 48000, 'ombathaayiram': 9000,
    'forty-eight thousand five hundred': 48500, 'fifteen thousand': 15000, 'a lakh': 100000, 'half a lakh': 50000,
  };
  for (const [said, rupees] of Object.entries(cases)) assert.deepEqual(spokenAmounts(said), [rupees], said);
});
test('numbers that are not money stay out', () => {
  for (const said of ['ஆறு பேர் வந்தாங்க', 'ரெண்டு மணி நேரத்துக்கு முன்னாடி', 'பல லட்சம் ரூபாய் தருவேன்னு', 'லட்சம் பேர் பார்த்தாங்க', 'ஆயிரம் தடவை சொன்னேன்',
    'ஐம்பது வயசு ஆளு', 'என் பேரனுக்கு பதினஞ்சு வயசு']) {
    assert.deepEqual(spokenAmounts(said), [], said);
    assert.equal(spokenTime(said), null, said);
  }
});
test('Tamil clock times, but not a length of time', () => {
  assert.deepEqual(spokenTime('காலைல பத்து மணிக்கு'), { h: 10, min: 0 });
  assert.deepEqual(spokenTime('பத்தரை மணிக்கு'), { h: 10, min: 30 });
  assert.deepEqual(spokenTime('பதினொரு மணிக்கு'), { h: 11, min: 0 });
  assert.deepEqual(spokenTime('சாயங்காலம் ஆறு மணிக்கு'), { h: 18, min: 0 });
  assert.equal(spokenTime('நாலு மணி நேரம் வீடியோ கால்'), null);
});
test('bank names in Tamil, and everyday spellings', () => {
  const banks = { 'ஸ்டேட் பாங்க்': 'SBI', 'எஸ்பிஐ': 'SBI', 'எச்டிஎஃப்சி': 'HDFC', 'ஐசிஐசிஐ': 'ICICI', 'கனரா பேங்க்': 'CANARA', 'ஐஓபி': 'IOB', 'இந்தியன் பேங்க்': 'INDIAN', 'indian overseas bank': 'IOB' };
  for (const [said, code] of Object.entries(banks)) assert.equal(detectBank('', said)?.code, code, said);
  assert.equal(classifyStory('போலிஸ்னு சொல்லி மிரட்டினாங்க').scam.id, 'digital_arrest');
  assert.equal(classifyStory('லாட்டரி விழுந்திருக்குன்னு சொன்னாங்க').scam.id, 'lottery');
  assert.equal(parseMismatchAnswer('தனி பணம்'), 'another');
});

const explain = (text, sender = '') => explainMessage(text, sender, checkMessage(text, sender, []));
test('an ordinary debit, credit or code message is put in plain words', () => {
  const debit = explain('Sent Rs.48500.00 From HDFC Bank A/C *4521 To demo.fraud@upi On 28/11/26 at 10:42 Ref 432188901128');
  assert.equal(debit.kind, 'debit');
  assert.match(debit.en, /48500 rupees left your HDFC Bank account on 28\/11 at 10:42/);
  assert.match(debit.ta, /48500 ரூபாய்/);
  const credit = explain('Rs 12000 credited to your A/c XX4521 on 28/11/26. Avl bal Rs 15000');
  assert.equal(credit.kind, 'credit');
  assert.match(credit.en, /do not send it/);
  assert.equal(explain('Your OTP is 482913. Do not share it with anyone. -HDFC Bank').kind, 'code');
  assert.equal(explain('Thatha, I paid Rs 500 for the milk'), null);
  assert.equal(explain('Thatha, send me the photos when you are free'), null);
});
test('a risky message says which trick it is, in both languages', () => {
  const cases = [
    ['You are under digital arrest. CBI police will arrest you.', /act like the police/], ['Dial *401*9876543210# now', /forwards your calls/],
    ['Please share your OTP to verify KYC', /secret code/], ['Someone says your grandson is in hospital', /family is in trouble/],
  ];
  for (const [text, why] of cases) { const e = explain(text); assert.equal(e.kind, 'trick', text); assert.match(e.en, why, text); assert.match(e.ta, /[\u0B80-\u0BFF]/); }
});

test('a step is done only when she marks it', () => {
  const c = newCase();
  applySms(c, 'Sent Rs.48500.00 From HDFC Bank A/C *4521 On 28/11/26 Ref 432188901128');
  assert.equal(progress(c).count, 0);
  assert.equal(progress(c).next.id, 'called');
  c.ack = '12345678';
  assert.equal(progress(c).next.id, 'notice');
  c.done.notice = c.done.filed = c.done.family = 'now'; c.evidence = [0, 1, 2];
  assert.equal(progress(c).next.id, 'evidence');
  assert.match(whatsLeft(c).en, /4 of 5 steps done. Next: keep your evidence/);
  c.evidence.push(3);
  assert.equal(progress(c).next, null);
  assert.match(whatsLeft(c).en, /Ombudsman/);
});
test('a question about what is left is recognised, and a story is not', () => {
  for (const q of ['அடுத்து என்ன?', 'என்ன பாக்கி', 'இப்போ என்ன செய்யணும்', 'அடுத்தது என்ன செய்ய', 'aduthu enna', 'ippo enna pannanum', "what's left?", 'what do I do now', 'next step']) assert.equal(asksWhatsLeft(q), true, q);
  for (const s of ['போலீஸ் வீடியோ கால் பண்ணாங்க', 'அதே பணம்', 'எனக்கு என்ன செய்யறதுன்னு தெரியாம நாப்பத்தி எட்டாயிரம் அனுப்பிட்டேன் அவங்க சொன்னாங்க', 'I sent 500 rupees', 'என்ன ஆச்சுன்னா போலீஸ் போன் பண்ணாங்க']) assert.equal(asksWhatsLeft(s), false, s);
});
test('the family message is in Tamil and English, with the next step', () => {
  const c = newCase();
  applySms(c, 'Sent Rs.48500.00 From HDFC Bank A/C *4521 On 28/11/26 Ref 432188901128');
  applyStory(c, 'police video call');
  c.done.called = 'now';
  const [ta, en] = familyMessage(c).split('\n\n');
  assert.match(ta, /₹48,500/); assert.match(ta, /முடிந்தது: 1930/); assert.match(ta, /அடுத்தது:/);
  assert.match(en, /FRAUD ALERT/); assert.match(en, /Done: Call 1930/); assert.match(en, /Next: please help me send the notice/);
  assert.ok(!familyMessage(c).includes('4521'), 'account digits are not shared');
});
