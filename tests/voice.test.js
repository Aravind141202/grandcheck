import test from 'node:test';
import assert from 'node:assert/strict';
import { splitForSpeech, micProblem } from '../app/js/voice.js';

const squash = s => s.replace(/\s+/g, ' ').trim();

test('a long reply is spoken in short parts with nothing lost', () => {
  const reply = 'சரி. வங்கி SMS-ல் உள்ள 48500 ரூபாயைப் பயன்படுத்துகிறேன். நீங்கள் 48000 ரூபாய் என்றீர்கள். SMS-ல் 48500 ரூபாய் உள்ளது. இது அதே பணமா, இன்னொரு பணமா, அல்லது உறுதியாகத் தெரியவில்லையா?';
  const parts = splitForSpeech(reply);
  assert.ok(parts.length > 3);
  assert.ok(parts.every(p => p.length <= 120), String(parts.map(p => p.length)));
  assert.equal(squash(parts.join(' ')), squash(reply));
});
test('amounts written with a full stop or comma stay whole', () => {
  assert.deepEqual(splitForSpeech('Sent Rs.48,500.00 today. Call 1930.'), ['Sent Rs.48,500.00 today.', 'Call 1930.']);
});
test('one very long sentence breaks at commas or spaces, never inside a word', () => {
  const digits = Array.from({ length: 12 }, (_, i) => `${i} 2 3 4 5`).join(', ');
  const words = Array(60).fill('word').join(' ');
  for (const text of [digits, words]) {
    const parts = splitForSpeech(text);
    assert.ok(parts.length > 1 && parts.every(p => p.length <= 120));
    assert.equal(squash(parts.join(' ')), squash(text));
  }
  assert.ok(splitForSpeech(digits)[0].endsWith(','));
  assert.ok(splitForSpeech(words).every(p => p.split(' ').every(w => w === 'word')));
});
test('empty text gives nothing to speak', () => {
  for (const text of ['', '   ', undefined, null]) assert.deepEqual(splitForSpeech(text), []);
});
test('each microphone problem has its own Tamil and English line', () => {
  const codes = ['no_speech_recognition', 'not-allowed', 'network', 'audio-capture', 'something-else'];
  const lines = codes.map(micProblem);
  for (const l of lines) { assert.match(l.ta, /[\u0B80-\u0BFF]/); assert.match(l.en, /[a-z]/i); }
  assert.equal(new Set(lines.map(l => l.en)).size, codes.length);
  assert.deepEqual(micProblem('service-not-allowed'), micProblem('not-allowed'));
});
