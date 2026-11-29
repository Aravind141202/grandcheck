import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newCase, applySms, addPayment, applyStory, applyCorrection, checkMessage, parseMismatchAnswer, answerMismatch, payments, totalAmount, amountUnconfirmed, buildPacket } from '../app/js/rules.js';
import { forwardingCode, installedFile, familyCall, links, safetyFlags } from '../app/js/safety.js';
import { demoSms, VOICE } from '../app/js/demo.js';
import { copilotCards, bankNotice } from '../app/js/kit.js';

const now = new Date(2026, 10, 29, 11, 0).getTime();
const verdict = (s, sender) => checkMessage(s, sender).verdict;

const SCAMS = {
  'electricity cut, call number': 'Dear consumer your electricity will be disconnected tonight at 9.30 pm. Please call our officer 9812345678 immediately.',
  'KYC link': 'Your SBI account will be blocked today. Update your KYC at http://sbi-kyc.top/verify',
  'digital arrest': 'This is CBI. A parcel in your name has drugs. You are under digital arrest. Do not tell anyone.',
  'investment group': 'Join our WhatsApp VIP stock group. Guaranteed 30% profit every week. Invest Rs 10000 today.',
  'job task': 'Earn Rs 3000 daily from home by liking YouTube videos. Message us on Telegram @earnfast',
  'fake loan': 'Your loan of Rs 5 lakh is pre approved without documents. Pay Rs 1999 charges to receive it today.',
  'wrong transfer': 'Sir I sent Rs 5000 to your number by mistake. Please return it, I am in hospital.',
  'receive money PIN': 'You have got a cashback of Rs 2000. Accept the request and enter your UPI PIN to receive it.',
  'relative in trouble': 'Grandpa it is me, I had an accident. Send money urgently to this friend, do not tell dad.',
  'courier fee': 'Your India Post parcel is on hold due to wrong address. Update within 12 hours: https://indiapost-help.com/track',
  'Tamil KYC': 'உங்கள் வங்கி கணக்கு முடக்கப்படும். உடனே உங்கள் ஓடிபி எண்ணை அனுப்புங்கள்.',
  'Tanglish OTP': 'Sir unga account block aagum, OTP sollunga udane',
};
const SAFE = {
  'bank OTP': '551204 is your OTP for login. Do not share it with anyone. -ICICI Bank',
  'bank debit': 'Rs 1200.00 debited from A/c XX1234 on 28-11-26 to VPA shop@okaxis. UPI Ref 433212345678. Not you? Call 18002586161',
  'family': 'Thatha, send me the photos when you are free',
  'delivery': 'Your Amazon package is out for delivery. Share delivery code 4821 only with the agent at your door.',
  'recharge': 'Your Jio plan expires tomorrow. Recharge on the MyJio app to continue services.',
};
for (const [name, message] of Object.entries(SCAMS)) test(`scam is high risk: ${name}`, () => assert.equal(verdict(message), 'HIGH_RISK'));
for (const [name, message] of Object.entries(SAFE)) test(`safe message has no scam signs: ${name}`, () => assert.equal(verdict(message), 'NO_SIGNS'));

test('a spoken description of a call gets a verdict', () => {
  for (const s of ['They are asking for my OTP', 'The caller asked me to send money', 'avanga OTP kekkaraanga', 'அவர்கள் என் ஓடிபி கேட்கிறார்கள்',
    'போலீஸ் வீடியோ காலில் பேசுகிறார்கள்', 'என் பேரன் ஆஸ்பத்திரியில் இருக்கிறான், உடனே பணம் அனுப்ப சொல்கிறார்கள்', 'पुलिस वाला वीडियो कॉल पर पैसे मांग रहा है']) {
    assert.equal(verdict(s), 'HIGH_RISK', s);
  }
  const r = checkMessage('Someone called saying my grandson is in hospital');
  assert.equal(r.verdict, 'WARNING'); assert.equal(r.flags.relative, 'warn');
});
test('other wordings of the same tricks', () => {
  for (const s of ['Madam I am calling from your bank. Please tell me the six digit code you just received.',
    'Congratulations! Your mobile number is selected for Rs 10 lakh reward. Pay registration amount of Rs 2500.',
    'We recorded a video of you. Pay Rs 20000 or we send it to all your contacts.',
    'Sir your electricity meter is not updated, download QuickSupport and I will help you.',
    'Aadhaar linked SIM will be deactivated in 2 hours. Press 1 to talk to officer.',
    'உங்கள் ஏடிஎம் கார்டு தடை செய்யப்பட்டது. கார்டு எண் மற்றும் பின் சொல்லுங்கள்.',
    'आपका बिजली कनेक्शन आज रात कट जाएगा, तुरंत 9812345678 पर कॉल करें']) assert.equal(verdict(s), 'HIGH_RISK', s);
  assert.equal(verdict('Appa, I reached the hospital for my duty. Will call at night.'), 'NO_SIGNS');
});
test('QR, card entry, multiplying money, app-install calls', () => {
  for (const s of ['I am an army officer renting your house. I will send money, just scan this QR code.',
    'Your reward points expire today. Redeem by entering card number and CVV.', 'Invest in our crypto plan and get 2 times return in 10 days.',
    'அவர்கள் கரண்ட் கட் ஆகும் என்று சொல்லி ஒரு ஆப் இன்ஸ்டால் செய்யச் சொல்கிறார்கள்', 'aapka card band ho jayega, jo code aaya hai woh batao',
    'We are from TRAI. Your number will be disconnected for illegal messages.', 'Netflix on hold. Update at netflix-billing.com/renew within 24 hours.']) assert.equal(verdict(s), 'HIGH_RISK', s);
});
test('warnings that say "never share" are not requests', () => {
  for (const s of ['OTP யாரிடமும் சொல்லாதீர்கள்', 'நாங்கள் உங்கள் OTP கேட்க மாட்டோம்', 'अपना ओटीपी किसी को न बताएं', 'Never dial *401# when a stranger asks.',
    'If anyone asks for your OTP, do not share it.', 'Do not install unknown apps or APK files.']) assert.notEqual(verdict(s), 'HIGH_RISK', s);
});
test('call-forwarding codes, typed or spoken', () => {
  for (const s of ['Dial *401*9876543210# to confirm your delivery', 'sir asked me to dial star four zero one star', '*21*9812345678# dial pannunga', 'Please dial 401 followed by my number']) {
    assert.ok(forwardingCode(s), s); assert.equal(verdict(s), 'HIGH_RISK', s);
  }
  for (const s of ['Rs 401 debited from your account', 'Call 1930', 'dial ##002# to cancel']) assert.equal(forwardingCode(s), null, s);
});
test('installed file and life certificate', () => {
  for (const s of ['I installed a file from WhatsApp', 'whatsapp la vandha file install panniten', 'வாட்ஸ்அப் பைல் இன்ஸ்டால் பண்ணிட்டேன்']) assert.ok(installedFile(s), s);
  assert.equal(installedFile('Install this app now'), false);
  assert.equal(verdict('Your pension will stop. Submit life certificate today, download JeevanPramaan.apk'), 'HIGH_RISK');
});
test('lookalike links are found, official ones are not', () => {
  assert.equal(links('see https://indiapost-help.com/x').lookalike, 'indiapost-help.com');
  for (const s of ['https://www.indiapost.gov.in/track', 'https://www.icicibank.com/statement', 'pay shop@okaxis']) assert.equal(links(s).lookalike, null, s);
  assert.equal(verdict('Details: https://www.icicibank.com/statement'), 'NO_SIGNS');
});
test('an unknown link or a bank using a mobile number is a warning', () => {
  assert.equal(verdict('See the photos at https://my-album.com/a'), 'WARNING');
  assert.equal(verdict('This is your bank. We will talk about your account.', '9812345678'), 'WARNING');
});
test('a family emergency needs money or trouble', () => {
  assert.equal(familyCall('Amma I will come home tonight'), null);
  assert.equal(familyCall('Mom, new number. Send money urgently'), 'high');
});
test('AutoPay shows the cancel step and the PIN tip', () => {
  const f = safetyFlags('UPI AutoPay mandate of Rs 999 created');
  assert.equal(f.autopay, true); assert.equal(f.pinTip, true);
});
test('a forwarding code in her story is not read as money', () => {
  for (const s of ['avanga *401*9876543210# dial panna sonnaanga', 'sir asked me to dial star 401 star']) {
    const c = newCase(); applyStory(c, s, now); assert.equal(c.amount, null, s);
  }
});

const mismatched = () => { const c = newCase(); applySms(c, demoSms(now), '', now); applyStory(c, VOICE.tamil.text, now); return c; };
test('answers about the amount, in several languages', () => {
  for (const s of ['same payment', 'அதே பணம் தான்', 'adhu dhaan', 'वही है']) assert.equal(parseMismatchAnswer(s), 'same', s);
  for (const s of ['another payment', 'illa, vera panam', 'இன்னொரு பணம்', 'it is not the same', 'दूसरा']) assert.equal(parseMismatchAnswer(s), 'another', s);
  for (const s of ['not sure', 'theriyala', 'எனக்குத் தெரியவில்லை', 'पता नहीं']) assert.equal(parseMismatchAnswer(s), 'unsure', s);
  assert.equal(parseMismatchAnswer('Kadaisi number 8 illa, 9.'), null);
  assert.equal(parseMismatchAnswer(VOICE.tamil.text), null);
});
test('before an answer, and when not sure, the amount is marked not confirmed', () => {
  const c = mismatched();
  assert.equal(amountUnconfirmed(c), true);
  answerMismatch(c, 'unsure');
  assert.match(copilotCards(c)[0].lines.join(' '), /Not confirmed/);
  assert.match(buildPacket(c)[2].fields.find(f => f[0] === 'Amount')[1], /not confirmed/);
  assert.match(bankNotice(c, now).body, /not yet confirmed/);
});
test('same payment keeps the SMS amount and is not asked again', () => {
  const c = mismatched(); answerMismatch(c, 'same');
  assert.equal(totalAmount(c), 48500); assert.equal(amountUnconfirmed(c), false);
  applyStory(c, '48 aayiram pochu', now);
  assert.equal(c.mismatch.answer, 'same');
});
test('another payment is kept separately, and its SMS replaces the spoken entry', () => {
  const c = mismatched(); answerMismatch(c, 'another');
  assert.equal(payments(c).length, 2); assert.equal(totalAmount(c), 96500);
  applyStory(c, '48 aayiram pochu', now);
  assert.equal(payments(c).length, 2);
  assert.equal(addPayment(c, 'Sent Rs.48000.00 From HDFC Bank A/C *4521 To demo.fraud@upi On 29/11/26 Ref 432188905555', now).ok, true);
  assert.equal(payments(c).length, 2); assert.equal(totalAmount(c), 96500); assert.equal(payments(c)[1].utr, '432188905555');
  answerMismatch(c, 'another'); // tapping again must not count it twice
  assert.equal(payments(c).length, 2);
});
test('changing the answer removes the spoken entry', () => {
  const c = mismatched(); answerMismatch(c, 'another'); answerMismatch(c, 'same');
  assert.equal(payments(c).length, 1);
});
test('the digit correction still works while a question is open', () => {
  const c = mismatched();
  assert.equal(applyCorrection(c, VOICE.fix.text).value, '9876543219');
});
