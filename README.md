# GrandCheck Golden Hour

[![tests](https://github.com/Aravind141202/grandcheck/actions/workflows/test.yml/badge.svg)](https://github.com/Aravind141202/grandcheck/actions/workflows/test.yml)

**Live:** https://grandcheck.netlify.app (track: Everyday access)

**Two clocks decide whether a fraud victim gets money back: the golden hour to freeze it via 1930, and the deadline to tell the bank in writing.**

You share or paste the bank SMS and say what happened in Tamil, Hindi or English. GrandCheck uses fixed rules to prepare the 1930 call details, a written bank notice and complaint fields. A second tab, "Is this real?", checks a suspicious message, or what a caller is saying, spoken aloud. An optional AI listener helps it understand free speech; **AI listens, rules decide**. Built for the Scaler x Wispr Flow voice-first hackathon.

The screen is in English by default. The **English / தமிழ்** switch at the top shows the screen in Tamil and speaks replies in Tamil.

## What it does

| When | What she gets |
|---|---|
| Before a scam | Speak what the caller said, or paste a message. The answer is **High risk**, **Warning signs, ask family** or **No scam signs found** (never "safe"). |
| During a scam | "Are they still talking to you?" and a spoken instruction to hang up. A **family code word** card with a button that calls the family's real number. |
| After a scam | 1930 call cards, a timed bank notice, complaint fields, two countdowns. If the amount she says differs from the bank SMS, she is **asked by voice**: same payment, another payment, or not sure. |
| Days later | **What’s left?** Five steps (call 1930, tell the bank, file, keep evidence, tell family), marked by her. Ask “அடுத்து என்ன?” (what next?) by voice. The family WhatsApp message goes in Tamil and English. |
| Any bank message | A bank debit, credit or one-time-code message is put in plain words. A risky one says **why**. An unknown debit goes into the case with one tap. |
| Easier to use | **A+** for larger text. Tamil amounts as people say them (for example நாப்பத்தெட்டாயிரம், ஒன்றரை லட்சம்). |
| Special traps | Call-forwarding codes (`*401*` and similar) with `##002#` steps, a file installed from WhatsApp, UPI AutoPay, "enter your PIN to receive money", pension life-certificate links. |

## Start in one command

You need Docker with Compose and a free port 8080. The first run downloads the `nginx:1.27-alpine` image.

```bash
docker compose up
```

Open **http://localhost:8080**. You need no `.env` file, API key or `npm install`. [`.env.example`](.env.example) says the same: there are no variables.

## AI listening and hands-free

| | What happens |
|---|---|
| Free speech | Her words go to a small server function, which asks an AI model (DeepSeek `deepseek-flash`, or Claude Haiku 5.5) for four fields only: amount, scam type, her answer to the amount question, and her answer to a yes/no question. Each is checked. The AI fills only what the rules did not find; if both found different amounts, she is asked. The bank SMS still wins. |
| Message check | When the rules do not already say high risk, the AI gives a second opinion. It can **raise** the warning, never clear one, and the line she hears is picked from fixed text. |
| Privacy | The screen says words go to an AI service, names it, and has an off switch. OTPs, PINs, 9+ digit numbers and payment IDs are hidden before sending, on the phone and again on the server. |
| If it fails | No key, offline, slow or over the limit: the rules carry on. |
| Spending cap | The app stops calling the AI at **US$1** in total. It sets money aside before each call, counts at the highest listed price, and keeps the total in Netlify Blobs. If the total cannot be read, no call is made. With Docker the total restarts when the server does. |
| Hands-free | Press **Talk to me: one tap, then just speak**, or tick **Hands-free**. The mic opens after each reply. Off by default. |

The app starts without a key and says **key not set**. To turn the AI on, set `DEEPSEEK_API_KEY` or `ANTHROPIC_API_KEY` (DeepSeek is used if both are set): locally in `.env` (see `.env.example`) before `docker compose up --build`, or in the hosting project's environment variables.

## Voice only, after one tap

| She says | What happens |
|---|---|
| "ஆமா" / "இல்ல" / "ஆச்சு" (yes, no, done) | Answers "are they still talking to you?" and confirms she hung up |
| Her story, in her own words | Amount, number, bank, time and trick are picked out and read back |
| "மறுபடியும்" (say again) | The last question or card is repeated |
| "அடுத்து என்ன?" (what next?) | The next unfinished step |
| "விவரங்கள் காட்டு" (show details), then "அடுத்தது" (next), "மூடு" (close) | The 1930 cards, read one at a time |
| "இது உண்மையா?" (is this real?) | Moves to the message check, which then listens |
| "நிறுத்து" (stop) | Stops speaking and listening |

Commands count only when they are the whole utterance, so a story containing "call" or "stop" stays a story. Starting a phone call or sending the family message still needs her tap: the browser requires it.

### When the words are unfamiliar

1. **Rules** read the sentence.
2. **Other readings** from the speech engine fill a gap. If they give a different sum of money, she is asked.
3. **The AI listener**, when on, fills what is still missing.
4. **Yes/no questions** if the trick is still unknown ("Did they say they were police?"), one at a time. She never has to find the right words. When every answer is no, the questions stop.

## Judge path (no microphone or Tamil needed)

Use the **Judge demo: no mic or Tamil needed** toolbar (across the top of the page; below the app on a phone). Press these in order.

| Button | What to look for |
|---|---|
| **1. Load scam SMS** | A sample ₹48,500 HDFC debit, timed 18 minutes ago. Both clocks start. |
| **2. Simulate Tamil voice** | The story says 48 thousand; the SMS says ₹48,500. GrandCheck asks whether it is the same payment, another payment, or not sure. Tap an answer, or press **Answer by voice**. Until then the amount is marked "not confirmed". The words heard appear with an English subtitle. |
| **3. Simulate correction** | "The last digit is not 8, it is 9" (spoken in Tanglish) changes the scammer's phone to 9876543219. |
| **4. Open 1930 co-pilot** | One detail per screen. Press **Read aloud** to hear it, **Next** to move on (it reads the next one), then **Close**. |
| **5. Copy bank notice** | The timestamped notice is copied to your clipboard. |

The **How GrandCheck decided** panel lists the rules applied to your case. Its score line counts simulated lines as voice turns.

Then try the second row:

- **Add 2nd payment:** the total becomes ₹1,10,500 and an e-Zero FIR note for ₹1 lakh or more appears.
- **Simulate Hindi voice:** starts the sample case again and runs a Hindi story through the same rules (it asks first if you have done more steps).
- **Try “Is this real?”:** a fake electricity KYC message is marked high risk. The family-verified sender list starts empty.
- On that tab, type `Dial *401*9876543210# to confirm your parcel` for the call-forwarding card, or `Someone called saying my grandson is in hospital` for the family code word card.
- On **Is this real?**, paste a bank debit message: it is explained in plain words, with **I did not make this payment**.
- Back on the first tab, mark a step in **What’s left?**, or type `what's left?` under **Type instead**.
- **Reset:** clears the case.

All demo names, numbers and IDs are made-up samples. The simulated voice lines use the rules only, so they behave the same with or without the AI; speak or type your own words to try the AI.

## Use your real voice

1. Open the app in Chrome or Edge, on `localhost` or an https address, with internet.
2. For Tamil, press **தமிழ்** at the top. This also sets **Speech language** at the bottom of the page, where you can still choose Tamil, Hindi or English. A first visit listens in English.
3. Press **I have lost money. Help me now**, then answer **No** (or **Yes**, then **I have hung up**).
4. Paste a bank SMS and press **Use this SMS**, or skip this step.
5. Press **Tap and speak. Stops when you stop**, allow the microphone and talk. Listening ends after a 2.5-second pause. If it asks about two different amounts, say "same", "another" or "not sure" (or அதே, வேற, தெரியல).
6. To fix a spoken phone number or UTR, say "kadaisi number 8 illa 9" (old digit first, using your own digits). A UTR read from the SMS stays locked.

You can also open **Type instead**.

## Share a bank SMS on Android

> **Status:** the share target is implemented and checked by a simulated POST in a desktop browser. It is **not yet tested on a real phone**.

1. Deploy `app/` to an https host (`netlify.toml` is included) and open that address in Chrome on Android.
2. Choose **Install app** in the Chrome menu.
3. In your messaging app, share the bank SMS text to **GrandCheck**.

On a desktop, you can try the receiving screen with [this sample link](http://localhost:8080/#sms=Sent%20Rs.900.00%20From%20HDFC%20Bank%20Ref%20432188900000). If a case is already open, GrandCheck **asks** whether to add the new SMS, replace the first payment, start a new case or cancel. A shared SMS never silently replaces a case.

## Hackathon rules

| Rule | How it is met | Where to check |
|---|---|---|
| Public GitHub | The project is to be submitted as a public repository. | Open the repository link while signed out. |
| `docker-compose.yml` | `web` (nginx, port 8080) serves the app; `api` is the optional AI listener. | `docker-compose.yml`, `Dockerfile`, `Dockerfile.api`, `nginx.conf` |
| Starts with no secret keys | Rules run in the browser; voice uses the browser's Web Speech API. The AI listener reports "key not set". | Run `docker compose up` with no `.env` file. |
| `.env.example` | Lists the two optional variables, `DEEPSEEK_API_KEY` and `ANTHROPIC_API_KEY`, with no values. | `.env.example` |
| 300+ lines of own code | Over 1,000 non-blank, non-comment lines of app JavaScript, not counting HTML, CSS or tests. The app itself uses no third-party libraries; the AI listener uses the official Anthropic SDK and, on Netlify, `@netlify/blobs`. | `app/js/`, `app/sw.js` |

## Project layout

```text
app/
  index.html, css/style.css   Screens, demo bar, styles
  js/app.js                   Screens and conversation flow
  js/parse.js                 Bank SMS, spoken numbers, scam keywords, masking
  js/rules.js                 Case state, amount question, corrections, complaint packet, message check
  js/safety.js                Scam patterns and advice cards (forwarding, family call, AutoPay, links)
  js/explain.js               Plain words for a message: why it is a trick, or what it says
  js/progress.js              The "What's left?" steps and the spoken answer
  js/ai.js, js/aifields.js    Calls the AI listener; what it may report, and the checks
  js/commands.js, js/guided.js  Spoken commands, yes/no answers and the questions
  js/clocks.js                Golden hour, bank deadline, FIR note, compensation estimate
  js/kit.js                   1930 cards, bank notice, family message
  js/voice.js                 Speech input and output
  js/demo.js                  Sample data for the demo bar
  sw.js, manifest.json        Install, offline copy, share target
  icons/, _headers            App icons, static-host security headers
server/                       The AI listener (used by Docker and Netlify)
netlify/functions/            Netlify entry point for the listener
bench/                        Before-and-after test: rules alone, then rules plus AI
tests/                        Node unit tests and a Playwright browser check
scripts/make-icons.js         Draws the app icons
Dockerfile, docker-compose.yml, nginx.conf, netlify.toml, package.json
```

## Tests

```bash
npm test
```

The optional browser check needs Python Playwright and Chrome (or Playwright's Chromium). Keep `docker compose up` running, then run this in a second terminal. Screenshots go to `screenshots/`.

```bash
python tests/e2e.py
```

### Test matrix (30 Nov 2026)

| Environment | What ran | Result |
|---|---|---|
| Node 22.12.0 | `npm test`: syntax checks and unit tests | 111 of 111 tests passed |
| Chrome desktop, 1366px, Playwright, app served by Docker nginx | First screen, English and Tamil screens, demo flow, amount question, advice cards, message check, shared-text safety, simulated share POST, offline reload, What’s left, plain-words messages, larger text | 80 of 80 checks passed |
| Same Chrome, 375px viewport emulation | Same checks, plus the phone header and folded rules panel | 83 of 83 checks passed |
| Same Chrome, stand-in speech engine and microphone | Late-loading voices, long replies, no Tamil voice, unsupported browser, blocked mic, offline, no stray text | 21 of 21 checks passed |
| Same Chrome, stand-in AI answers | No key, filling gaps, hidden numbers, failure fallback, second opinion, off switch, hands-free | 16 of 16 checks passed |
| Chrome on a Windows laptop, real speech engine | The three-part opening reply, spoken in English (this laptop has no Tamil voice) | Played to the end |
| Real phone | Not tested | None |
| Same Chrome, scripted speech | One tap, then voice only: hang-up, story, yes/no questions, cards, message check, stop, silence, two readings of a sum | 16 of 16 checks passed |
| Clean copy, no `.env` | Starts; page served; AI listener answers "key not set" | Passed |
| Real microphone speech | Not tested | None |
| Live site, real AI (30 Nov) | Six sample calls in Tamil and English; ten calls sent together against the spending total | All six answered correctly in 1.6 to 2.4 seconds; the total counted all ten exactly |

### Before and after: new sentences, 30 Nov 2026

`node bench/run.mjs <site>` runs 40 new sentences through the rules alone and then with the AI. All 40 were written by the AI assistant that built the app, so this is **not an independent test**.

Run on the live site with DeepSeek `deepseek-flash`; 40 AI calls, none failed. The full output is in [`bench/last-result.json`](bench/last-result.json).

| Measure | Rules alone | Rules plus AI |
|---|---|---|
| Spoken amounts read correctly | 7 of 12 | 10 of 12 |
| Scam type recognised | 0 of 10 | 9 of 10 |
| Scam messages flagged | 2 of 10 | 10 of 10 |
| Ordinary messages left alone | 8 of 8 | 8 of 8 |

Both wrong amounts were sums said in quarters or halves of a lakh ("ஒன்னே கால் லட்சம்" read as 150,000 instead of 125,000, and "dhai lakh" as 200,000 instead of 250,000). The app reads every spoken amount back so she can correct it, and the bank SMS wins when there is one. One lottery story was still not recognised.

### How well does the message check do?

It is a set of keyword rules, so it misses wording it has never seen. Measured on 29 Nov 2026 with made-up messages:

| Set | Result before any rule was changed for it |
|---|---|
| First list of 12 scams and 5 safe messages | 5 of 12 scams high risk, no false alarms |
| 12 fresh scams and 12 safe messages | 5 of 12 high risk, 6 of 12 flagged at all; 2 safe messages got a warning |
| 10 more fresh scams and 8 safe messages | 3 of 10 high risk, 5 of 10 flagged at all; no false alarms |

The rules were then widened, and those scam messages are now flagged. That does **not** show how the next new message will do. Expect misses. This is why the clean result is worded "No scam signs found, but that does not prove it is safe".

## Known limits

- **Nothing is filed automatically.** There is no public 1930 or portal filing API. You call 1930, send the bank notice and file at cybercrime.gov.in yourself.
- Speech input needs Chrome or Edge and internet. When the browser, permission or connection does not allow it, the app says why and moves to the typing box. The browser vendor's speech service processes the audio. Typing and the rules work offline after the app has been loaded and saved once.
- Spoken replies follow the screen language. Tamil replies need a Tamil voice in the browser; otherwise they are in English, and the start screen says so. Hindi is understood, but there is no Hindi screen or Hindi reply.
- In Tamil mode the screens she uses are in Tamil. The bank notice, complaint field names, compensation text, rules panel and judge demo bar stay in English. The Tamil wording has not been reviewed by a second reader.
- Keyword rules can miss scams (see above), and spoken number words are only partly covered. The AI can also be wrong, in either direction. A "verified" sender name can be faked. Check every detail before you use it.
- **What’s left?** shows only what she marks. The app cannot see a call, an email or a government form.
- Plain-words explanations come from rules. They report what a message says, not whether it is true.
- Many everyday Tamil number forms are understood, not all of them. None has been tested with real speech.
- `##002#` is the standard GSM code to cancel call forwarding. It is not tested here on any operator, so the card also says to check phone settings or ask the mobile company.
- Voice corrections change only the last digit of a spoken number, or an amount that did not come from an SMS. Other mistakes need **Reset** or a new sentence.
- A payment kept as "another" has only the spoken amount until its SMS is added.
- Bank working days skip only Sundays. Saturdays and bank holidays are counted, which can only make the shown date earlier.
- RBI compensation applies only to frauds from 1 Jan 2027 and is temporary. The amount is an estimate; confirm rules and deadlines with your bank.
- Sharing to the app needs Android Chrome and the installed app, and is untested on a real phone.

## Privacy

- No account. The only server code is the AI listener. It keeps nothing and logs only the kind of failure, never her words.
- With **AI help** on and a key available, what she says or checks is sent through that listener to the service whose key is set (DeepSeek or Anthropic; DeepSeek is a company based in China), after OTPs, PINs, 9+ digit numbers and payment IDs are hidden. Names and other details in the words are not hidden. Turn the switch off to send nothing.
- The case is stored in this browser's `localStorage`, as are the family-verified sender list, family code word, family phone number, screen language, speech language and text size. The case includes the steps and evidence she has ticked. **Reset** removes the case only.
- The family code word is stored as plain text so it can be shown again. Do not reuse a PIN or password as the code word.
- OTPs, PINs, CVVs, passwords and card numbers are masked by pattern before the case is saved. Pattern masking can still miss a secret said in an unusual way. Never say or paste a secret.
- A shared SMS is passed to the page after `#`, a part of the address that browsers do not send to servers, and is then removed from the address bar. This needs the installed app; without it, a share request reaches the web server, which discards it.
- Speech audio goes to the browser vendor's speech service. WhatsApp, email and official-site buttons open those services only when you press them; WhatsApp and email links carry case or message text.
