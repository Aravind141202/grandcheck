// One test for each problem found in the code review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskSecrets, parseBankSms, parseCorrection, spokenAmounts, spokenTime } from '../app/js/parse.js';
import { newCase, applySms, addPayment, applyStory, applyCorrection, payments, totalAmount, earliestPayment, checkMessage } from '../app/js/rules.js';
import { demoSms, demoSecondSms, VOICE } from '../app/js/demo.js';

const now = new Date(2026, 10, 29, 11, 0).getTime();

test('the balance is never the amount lost', () => {
  assert.equal(parseBankSms('Dear Customer, Avl Bal Rs.152340.50. Rs.48500.00 debited from A/c X4521').amount, 48500);
  assert.equal(parseBankSms('A/c X4521 debited for Rs:48500.00').amount, 48500);
  assert.equal(parseBankSms('A/c X4521 debited INR.48500').amount, 48500);
});
test('masking keeps amounts and hides codes', () => {
  for (const s of ['OTP kuduthen, 48000 pochu', 'I gave the OTP and lost 48000', 'ओटीपी बताया और 48000 कट गए']) assert.match(maskSecrets(s), /48000/, s);
  const sms = maskSecrets('Your OTP for txn of Rs 48500 is 482913');
  assert.match(sms, /48500/); assert.doesNotMatch(sms, /482913/);
  for (const s of ['Use 482913 as your OTP', '482-913 is your OTP', 'OTP 4 8 2 9 1 3', 'OTP four eight two nine one three', '482913 your otp', 'password 998877', 'Use 482913 to log in. OTP valid for 10 minutes']) {
    assert.doesNotMatch(maskSecrets(s).replace(/[\s-]/g, ''), /482913|998877/, s);
  }
  assert.match(maskSecrets('OTP kettaanga, number 98765 43218'), /98765 43218/);
  assert.match(maskSecrets('Never share OTP. Ref 432188901128'), /432188901128/);
});
test('a trusted sender cannot make a scam look verified', () => {
  const trusted = ['VM-SBIINB', 'AD-MYBANK'];
  for (const s of ['Your account will be blocked today. Call 9876543210 immediately and transfer Rs 500 to verify@ybl',
    'Digital arrest: CBI officer. Transfer money to safe account', 'Dont share with anyone but send your OTP to our officer']) {
    assert.equal(checkMessage(s, 'AD-MYBANK', trusted).verdict, 'HIGH_RISK', s);
  }
  assert.equal(checkMessage('Your bill of Rs 1240 is due.', 'AD-MYBANK').verdict, 'NO_SIGNS'); // empty list by default
});
test('second payments: no double count, no credits, earliest date wins', () => {
  const c = newCase();
  const sbi = 'Rs 60000 debited from A/c XX4521\non 29-11-26. -SBI';
  applySms(c, sbi, '', now);
  assert.equal(addPayment(c, sbi, now).reason, 'duplicate');
  assert.equal(addPayment(c, 'Rs 10 credited to your A/c XX4521. Avl Bal Rs 500', now).reason, 'credit');
  addPayment(c, 'Rs 500 debited from A/c XX4521 on 23-11-26. -SBI', now);
  assert.equal(totalAmount(c), 60500); assert.equal(earliestPayment(c).when.getDate(), 23);
});
test('replacing the SMS drops the old details', () => {
  const c = newCase();
  applySms(c, demoSms(now), '', now);
  applySms(c, 'Rs 700 debited from A/c XX9999 -SBI', '', now);
  assert.equal(c.utr, null); assert.equal(c.vpa, null); assert.equal(c.when, null); assert.equal(c.amount, 700);
  const d = newCase();
  applySms(d, demoSms(now), '', now); addPayment(d, demoSecondSms(now), now); applySms(d, demoSecondSms(now), '', now);
  assert.equal(payments(d).length, 1);
});
test('corrections change only what was meant', () => {
  assert.deepEqual(parseCorrection('last digit is 9 not 8'), { kind: 'last_digit', from: '8', to: '9' });
  assert.deepEqual(parseCorrection(VOICE.fix.en), { kind: 'last_digit', from: '8', to: '9' });
  assert.equal(parseCorrection('police sonnaanga amount transfer pannu, naan 48000 anuppitten avanga number 98765 43218'), null);
  assert.equal(parseCorrection('amount 50000 not 48000').to, 50000);
  const c = newCase();
  applyStory(c, '4321 8890 1128', now); applyStory(c, 'avanga number 98765 43218', now);
  assert.equal(applyCorrection(c, 'UTR kadaisi number 8 illa 9').field, 'utr');
  assert.equal(c.suspectPhone, '9876543218');
});
test('stray numbers are ignored', () => {
  const c = newCase();
  applyStory(c, '48000 pochu, udane 1930 ku call pannen. avanga number 98765 43218', now);
  assert.equal(c.amount, 48000);
  applyStory(c, 'amma 2026 la nadanthathu', now);
  applyStory(c, 'en number 90000 11111', now);
  assert.equal(c.amount, 48000); assert.equal(c.suspectPhone, '9876543218');
});
test('dates and times', () => {
  assert.deepEqual(parseBankSms('Rs 5 debited on 2026-11-26 14:05').date, { y: 2026, m: 11, d: 26 });
  assert.equal(parseBankSms('Rs 5 debited on 26/11 at 14:05').date.d, 26);
  assert.deepEqual(parseBankSms('Rs 5 debited. AvlBal Rs2000(2026:11:26 14:05:11)').time, { h: 14, min: 5 });
  assert.equal(spokenTime('naan 1.50 lakh anuppitten'), null);
  assert.deepEqual(spokenTime('kaalaila 10 mani ku police call, raathiri varai pesinaanga'), { h: 10, min: 0 });
  const c = newCase();
  applyStory(c, '10 mani', now); applyStory(c, '9 mani', now);
  assert.equal(c.when.getHours(), 9);
});
test('Hindi and Tamil amounts', () => {
  const cases = { 'दो लाख पचास हजार': 250000, 'एक लाख बीस हजार': 120000, 'पचास हजार': 50000, '५०००० रुपये': 50000, '48ஆயிரம்': 48000, 'oru latcham': 100000, 'ஐம்பதாயிரம்': 50000, 'डेढ़ लाख': 150000,
    'நாற்பத்து எட்டு ஆயிரம்': 48000, 'நாற்பத்தி எட்டாயிரம்': 48000, 'ஒரு லட்சம்': 100000, 'ஐயாயிரம்': 5000 };
  for (const [said, value] of Object.entries(cases)) assert.deepEqual(spokenAmounts(said), [value], said);
});
// Found by the final reality check.
test('ordinary messages are not called high risk', () => {
  const ordinary = [
    '482913 is your OTP for txn of Rs.500.00 on HDFC Bank card ending 4521. Valid for 5 minutes. Do not share it with anyone.',
    'SBI never asks for your OTP, PIN or CVV. Do not share them with anyone.',
    'Your electricity bill of Rs 1240 is due on 05-12-2026. Pay before the due date to avoid disconnection.',
    'Your Airtel postpaid bill of Rs 499 is due today.', 'Your order will be delivered today between 2 PM and 6 PM.',
    'Rs 500 debited from A/c XX4521. Details: https://www.icicibank.com/statement', 'Dear customer, your KYC has been updated successfully.',
    'Your NetBanking password was changed successfully.', 'Amma I will come home tonight',
  ];
  for (const s of ordinary) assert.notEqual(checkMessage(s, 'XY-OTHER').verdict, 'HIGH_RISK', s);
});
test('common scams are still high risk', () => {
  for (const s of ['Mom I lost my phone, this is my new number. Please GPay 20000 now to 9876500000', 'You have won Rs 25 lakh in KBC lottery. Contact us.',
    'Dear customer your power will be cut tonight. Update KYC at bit.ly/eb-kyc', 'Please share your OTP to unblock your card', 'Install this app to verify: anydesk',
    'உங்கள் ஓடிபி சொல்லுங்கள்']) assert.equal(checkMessage(s).verdict, 'HIGH_RISK', s);
});
test('typed amounts and corrections', () => {
  const cases = { 'I sent two thousand and five hundred rupees': 2500, 'ஐந்தாயிரத்து ஐநூறு ரூபாய் போச்சு': 5500, 'पैंतालीस हजार रुपये कट गए': 45000 };
  for (const [said, value] of Object.entries(cases)) assert.deepEqual(spokenAmounts(said), [value], said);
  assert.equal(parseCorrection('no, it was 46000').to, 46000);
});
test('passwords, 15-digit cards and spaced PINs are masked', () => {
  const s = maskSecrets('My netbanking password is Ravi@123, card 3782 822463 10005');
  assert.doesNotMatch(s, /Ravi@123|822463/);
  assert.doesNotMatch(maskSecrets('my UPI PIN, 4-5-6-7'), /4-5-6-7/);
  assert.doesNotMatch(maskSecrets('I gave pin to him, it was 1234'), /1234/);
  assert.match(maskSecrets('I gave the OTP and the loss was 48000'), /48000/);
});
test('a junk paste does not become a payment', () => {
  const c = newCase();
  applySms(c, 'hello', '', now);
  assert.equal(c.sms, null);
});
