import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBankSms, spokenAmounts, spokenPhones, classifyStory, parseCorrection, spokenTime, chunkDigits, isVPA } from '../app/js/parse.js';
import { newCase, applySms, applyStory, applyCorrection, missingFields, buildPacket, checkMessage, goldenHour } from '../app/js/rules.js';

const SBI = 'Dear UPI user A/C X4521 debited by 48500.0 on date 29Nov26 trf to RAMESH KUMAR Refno 432188901128. If not u? call your bank. -SBI';
const HDFC = 'AD-HDFCBK: Sent Rs.48500.00 From HDFC Bank A/C *4521 To ramesh.k77@ybl On 29/11/26 Ref 432188901128 Not You? Call your bank';
const ICICI = 'ICICI Bank Acct XX521 debited for Rs 12,000.00 on 29-Nov-26; RAMESH K credited. UPI:512345678901. Call for dispute.';
const AXIS = 'INR 7500.00 debited A/c no. XX4521 29-11-26, 10:42:11 UPI/P2A/612345678901/SURESH M Not you? SMS BLOCKUPI';

test('SBI SMS', () => {
  const s = parseBankSms(SBI);
  assert.equal(s.isDebit, true); assert.equal(s.amount, 48500); assert.equal(s.utr, '432188901128');
  assert.equal(s.acctLast, '4521'); assert.equal(s.payee, 'RAMESH KUMAR'); assert.equal(s.bank.code, 'SBI');
  assert.deepEqual(s.date, { d: 29, m: 11, y: 2026 });
});
test('HDFC SMS with sender header', () => {
  const s = parseBankSms(HDFC);
  assert.equal(s.amount, 48500); assert.equal(s.vpa, 'ramesh.k77@ybl'); assert.equal(s.bank.code, 'HDFC'); assert.equal(s.utr, '432188901128');
});
test('ICICI SMS', () => {
  const s = parseBankSms(ICICI);
  assert.equal(s.amount, 12000); assert.equal(s.utr, '512345678901'); assert.equal(s.payee, 'RAMESH K'); assert.equal(s.bank.code, 'ICICI');
});
test('Axis SMS with time', () => {
  const s = parseBankSms(AXIS);
  assert.equal(s.amount, 7500); assert.equal(s.utr, '612345678901'); assert.equal(s.payee, 'SURESH M');
  assert.deepEqual(s.time, { h: 10, min: 42 });
});
test('spoken amounts', () => {
  assert.deepEqual(spokenAmounts('naan 48 aayiram anuppitten'), [48000]);
  assert.deepEqual(spokenAmounts('நாற்பது எட்டு ஆயிரம் போச்சு'), [48000]);
  assert.deepEqual(spokenAmounts('48 aayiram 500 rupees'), [48500]);
  assert.deepEqual(spokenAmounts('1.5 lakh'), [150000]);
  assert.deepEqual(spokenAmounts('Rs 48,000 pochu, number 98765 43210'), [48000]);
  assert.deepEqual(spokenAmounts('10 mani ku call'), []);
});
test('spoken phone numbers', () => {
  assert.deepEqual(spokenPhones('avanga number 98765 43218'), ['9876543218']);
  assert.deepEqual(spokenPhones('+91 98765-43210'), ['9876543210']);
  assert.deepEqual(spokenPhones('ombodhu ettu ezhu aaru anju naalu moonu rendu onnu poojyam'), ['9876543210']);
});
test('scam type and contact', () => {
  const r = classifyStory('oru police officer video call panni digital arrest nu sonnaaru');
  assert.equal(r.scam.id, 'digital_arrest'); assert.equal(r.contact.id, 'video_call');
});
test('corrections', () => {
  assert.deepEqual(parseCorrection('kadaisi number 8 illa 9'), { kind: 'last_digit', from: '8', to: '9' });
  assert.deepEqual(parseCorrection('கடைசி எண் 8 இல்ல 9'), { kind: 'last_digit', from: '8', to: '9' });
  assert.equal(parseCorrection('amount 48 aayiram 500').to, 48500);
});
test('time and chunking', () => {
  assert.deepEqual(spokenTime('kaalaila 10 mani'), { h: 10, min: 0 });
  assert.deepEqual(spokenTime('saayangaalam 6 mani'), { h: 18, min: 0 });
  assert.deepEqual(chunkDigits('432188901128'), ['4321', '8890', '1128']);
  assert.equal(isVPA('bad@'), false);
});
test('full demo case: mismatch, correction, packet', () => {
  const now = new Date(2026, 10, 29, 11, 0).getTime();
  const c = newCase();
  applySms(c, HDFC, '', now);
  applyStory(c, 'Inniki kaalaila 10 mani ku oru police officer video call panni digital arrest nu sonnaaru. Naan 48 aayiram anuppitten. Avanga number 98765 43218', now);
  assert.equal(c.amount, 48500); assert.deepEqual(c.mismatch, { spoken: 48000, sms: 48500 });
  assert.equal(c.suspectPhone, '9876543218');
  assert.equal(applyCorrection(c, 'kadaisi number 8 illa 9').ok, true);
  assert.equal(c.suspectPhone, '9876543219');
  assert.equal(applyCorrection(c, 'amount 50000').ok, false); // SMS amount is locked
  assert.deepEqual(missingFields(c), []);
  const p = buildPacket(c);
  assert.equal(p.length, 3);
  assert.match(p[0].fields[4][1], /UTR 432188901128/);
  assert.ok(c.trace.some(t => t.status === 'warn' && /Spoken amount/.test(t.rule)));
  assert.equal(goldenHour(c, now).known, true);
});
test('missing fields are asked for', () => {
  const c = newCase();
  applyStory(c, 'KYC update link click panninen, 5000 pochu', Date.now());
  assert.deepEqual(missingFields(c), ['utr', 'bank', 'when']);
});
test('Is this real? check', () => {
  assert.equal(checkMessage('Dear customer your power will be cut tonight. Update KYC at bit.ly/eb-kyc', 'VK-ALERTS').verdict, 'HIGH_RISK');
  assert.equal(checkMessage('Your bill of Rs 1240 is due on 30 Nov.', 'AD-MYBANK', ['AD-MYBANK']).verdict, 'VERIFIED');
  assert.equal(checkMessage('Your bill of Rs 1240 is due on 30 Nov.', 'XY-RANDOM').verdict, 'NO_SIGNS');
});
