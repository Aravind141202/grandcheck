import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskSecrets, spokenPhones, spokenAmounts, classifyStory, parseCorrection } from '../app/js/parse.js';
import { newCase, applySms, addPayment, applyStory, applyCorrection, totalAmount, missingFields, checkMessage, readyFields } from '../app/js/rules.js';
import { bankDeadline, compensation, firAlert } from '../app/js/clocks.js';
import { copilotCards, bankNotice, familyMessage, whatsappLink } from '../app/js/kit.js';
import { demoSms, demoSecondSms, VOICE } from '../app/js/demo.js';

const now = new Date(2026, 10, 29, 11, 0).getTime();

test('secrets are masked, UTRs are kept', () => {
  assert.equal(maskSecrets('Your OTP is 482913'), 'Your OTP is XXXX');
  assert.equal(maskSecrets('482913 is your OTP'), 'XXXX is your OTP');
  assert.equal(maskSecrets('card 4111 1111 1111 1234 used'), 'card XXXX1234 used');
  assert.equal(maskSecrets('Ref 432188901128'), 'Ref 432188901128');
});
test('a UTR is not read as a phone number, and phone plus amount is not a UTR', () => {
  assert.deepEqual(spokenPhones('ref 612345678901'), []);
  const c = newCase();
  applyStory(c, '48 aayiram, number 98765 43218', now);
  assert.equal(c.utr, null);
  const d = newCase();
  applyStory(d, '4321 8890 1128', now);
  assert.equal(d.utr, '432188901128');
});
test('"sonnaaru" is not read as "son"', () => {
  assert.equal(classifyStory('police sonnaaru').scam.id, 'digital_arrest');
  assert.equal(classifyStory('avanga sonnaaru').scam, null);
});
test('Hindi story is understood', () => {
  const c = newCase();
  applySms(c, demoSms(now), '', now);
  applyStory(c, VOICE.hindi.text, now);
  assert.equal(c.scam.id, 'digital_arrest'); assert.equal(c.contact.id, 'video_call');
  assert.equal(c.suspectPhone, '9876543218'); assert.equal(c.spokenAmount, 48000);
  assert.deepEqual(spokenAmounts('48 हज़ार'), [48000]);
  assert.equal(parseCorrection('आखिरी नंबर 8 नहीं 9').to, '9');
});
test('judge demo path gives a complete case', () => {
  const c = newCase();
  applySms(c, demoSms(now), '', now);
  applyStory(c, VOICE.tamil.text, now);
  assert.deepEqual(c.mismatch, { spoken: 48000, sms: 48500 });
  assert.equal(applyCorrection(c, VOICE.fix.text).value, '9876543219');
  assert.deepEqual(missingFields(c), []);
  assert.ok(readyFields(c) >= 12);
});
test('second payment adds to the total once and raises the FIR alert', () => {
  const c = newCase();
  applySms(c, demoSms(now), '', now);
  assert.equal(addPayment(c, demoSecondSms(now), now).ok, true);
  assert.equal(addPayment(c, demoSecondSms(now), now).reason, 'duplicate');
  assert.equal(totalAmount(c), 110500); assert.equal(firAlert(totalAmount(c)), true);
  assert.equal(copilotCards(c).filter(x => x.en.startsWith('UTR')).length, 2);
  assert.match(bankNotice(c, now).body, /Total: ₹1,10,500/);
});
test('bank deadline: 3 working days today, 5 days from 2027', () => {
  assert.equal(bankDeadline(new Date(2026, 10, 27)).date.getDate(), 1);   // Fri 27 Nov -> Tue 1 Dec (Sunday skipped)
  assert.equal(bankDeadline(new Date(2027, 0, 10)).date.getDate(), 15);
});
test('compensation estimate', () => {
  const in2027 = new Date(2027, 1, 1);
  assert.equal(compensation(28500, in2027).amount, 24225);
  assert.equal(compensation(48500, in2027).amount, 25000);
  assert.equal(compensation(50000, in2027).amount, 25000);
  assert.equal(compensation(60000, in2027).status, 'over_limit');
  assert.equal(compensation(28500, new Date(2026, 10, 29)).status, 'not_yet');
  assert.equal(compensation(28500, new Date(2028, 1, 1)).status, 'ended');
});
test('family link is encoded and bank warnings are not flagged', () => {
  const c = newCase(); applySms(c, demoSms(now), '', now);
  assert.ok(!whatsappLink(familyMessage(c)).includes(' '));
  assert.equal(checkMessage('Your bill is paid. Never share your OTP, PIN or CVV with anyone.', 'AD-MYBANK', ['AD-MYBANK']).verdict, 'VERIFIED');
  assert.equal(checkMessage('Share your OTP now', 'AD-MYBANK', ['AD-MYBANK']).verdict, 'HIGH_RISK');
});
