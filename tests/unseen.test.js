// Sentences the rules once got wrong (found by a stress test on 30 Nov 2026). Kept so they stay fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spokenAmounts } from '../app/js/parse.js';
import { checkMessage, parseMismatchAnswer } from '../app/js/rules.js';
import { stripWarnings } from '../app/js/safety.js';

test('joined Tamil, English-letter and Hindi amounts', () => {
  for (const [said, want] of [
    ['ஒன்பதாயிரத்து தொள்ளாயிரத்து தொண்ணூற்று ஒன்பது', 9999], ['பதினைஞ்சாயிரம் கட்டினேன்', 15000], ['irupathanjayiram', 25000],
    ['twelve and a half thousand', 12500], ['do lakh pachas hazar bhej diye', 250000], ['साढ़े सात हज़ार दे दिए', 7500], ['सवा लाख भेज दिया', 125000],
  ]) assert.deepEqual(spokenAmounts(said), [want], said);
});

test('“tell nobody” inside a threat does not hide the threat', () => {
  for (const text of [
    'போலீஸ்ல இருந்து பேசுறோம் உங்க ஆதார் மணி லாண்டரிங் கேஸ்ல இருக்கு யார்கிட்டயும் சொல்லாதீங்க',
    'உங்க போன்ல வந்த ஆறு இலக்க நம்பரை சொல்லுங்க அப்பதான் கார்டு ஆக்டிவ் ஆகும்',
    'Mummy this is my new number. I am stuck, urgently send 20000 on this UPI',
  ]) assert.equal(checkMessage(text).verdict, 'HIGH_RISK', text);
});

test('a real warning about a code is still read as a warning', () => {
  assert.ok(!/ஓடிபி/.test(stripWarnings('ஓடிபி யாரிடமும் சொல்லாதீர்கள்')));
  assert.equal(checkMessage('உங்கள் ஓடிபி 482910. யாரிடமும் சொல்லாதீர்கள்.').verdict, 'NO_SIGNS');
});

test('more ways of saying "the same payment"', () => {
  assert.equal(parseMismatchAnswer('அந்த பணம் தான்'), 'same');
  assert.equal(parseMismatchAnswer('yes that one only'), 'same');
  assert.equal(parseMismatchAnswer('no not that one'), 'another');
});
