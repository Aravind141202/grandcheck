"""Browser check of the whole judge path. Optional (needs Python Playwright).

Start the app with `docker compose up`, then:  python tests/e2e.py [screenshot-folder]
"""
import os
import re
import sys
from pathlib import Path
from playwright.sync_api import Error, sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:8080/")
SHOTS = Path(sys.argv[1] if len(sys.argv) > 1 else "screenshots")
SHOTS.mkdir(parents=True, exist_ok=True)
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


def until(page, expression, tries=160):
    # Polled from here: the app's security policy forbids evaluating strings inside the page.
    for _ in range(tries):
        try:
            if page.evaluate(expression):
                return
        except Error:
            pass  # the page was reloading; look again
        page.wait_for_timeout(50)
    raise AssertionError(f"timed out waiting for {expression}")


with sync_playwright() as p:
    try:
        browser = p.chromium.launch(channel="chrome")
    except Exception:
        browser = p.chromium.launch()
    for label, size in (("desktop", {"width": 1366, "height": 800}), ("phone", {"width": 375, "height": 760})):
        context = browser.new_context(viewport=size)
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=URL.rstrip("/"))
        page = context.new_page()
        problems = []
        page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.on("dialog", lambda d: d.accept())
        page.goto(URL, wait_until="networkidle")
        text = lambda s: page.locator(s).inner_text()
        shot = lambda n: page.screenshot(path=str(SHOTS / f"{label}-{n}.png"), full_page=True)

        def no_sideways_scroll(step):
            extra = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            check(f"{label}: no sideways scroll ({step})", extra <= 0, f"{extra}px")

        tamil = lambda s: bool(re.search("[\u0B80-\u0BFF]", s))
        # Visible text, leaving out the one Tamil word that is always there: the switch itself.
        header = lambda: text("header.appbar").replace(text("#uiTa"), "")
        whole = lambda: page.evaluate("document.body.innerText").replace(text("#uiTa"), "")
        shot("0-start"); no_sideways_scroll("start")
        for name, shown in (("header", header()), ("start screen", text("#startScreen")), ("tabs", text(".tabs"))):
            check(f"{label}: English by default, no Tamil in the {name}", shown.strip() and not tamil(shown), shown)
        check(f"{label}: first visit listens in English", page.input_value("#lang") == "en-IN")
        page.click("#uiTa")
        check(f"{label}: Tamil shows on the start button", tamil(text("#startBtn")), text("#startBtn"))
        page.reload(wait_until="networkidle")
        check(f"{label}: Tamil choice survives a reload", tamil(text("#startBtn")) and page.get_attribute("html", "lang") == "ta"
              and page.get_attribute("#uiTa", "aria-pressed") == "true" and page.input_value("#lang") == "ta-IN")
        shot("0a-start-tamil"); no_sideways_scroll("Tamil start")
        box = page.locator("#startBtn").bounding_box()
        check(f"{label}: Tamil main button on first screen", box["y"] + box["height"] <= size["height"], str(box))
        page.click("#uiEn")
        check(f"{label}: back to English", not tamil(text("#startBtn")) and page.input_value("#lang") == "en-IN")
        box = page.locator("#startBtn").bounding_box()
        check(f"{label}: main button on first screen", box["y"] + box["height"] <= size["height"], str(box))
        page.click("#startBtn"); no_sideways_scroll("still-on-call question")
        page.click("#onCallYes"); shot("0b-hang-up")
        page.click("#hungUp")
        check(f"{label}: focus lands on Call 1930", page.evaluate("document.activeElement.getAttribute('href')") == "tel:1930")
        page.click('[data-demo="reset"]')
        page.click('[data-demo="sms"]')
        check(f"{label}: clock 1 running", "min" in text("#clock1Time"), text("#clock1Time"))
        check(f"{label}: clock 2 has a date", "by " in text("#clock2Time"))
        shot("1-sms")
        page.click('[data-demo="tamil"]')
        check(f"{label}: mismatch spoken", "48500" in text("#say") and "48000" in text("#say"))
        shot("2-voice")
        page.click('[data-demo="fix"]')
        check(f"{label}: phone corrected", "9876543219" in text("#facts"))
        shot("3-fix"); no_sideways_scroll("case")
        check(f"{label}: English case screen has no Tamil", not tamil(whole()), "".join(l for l in whole().splitlines() if tamil(l))[:200])
        page.click('[data-demo="copilot"]')
        check(f"{label}: co-pilot opens", page.locator("#pilot").is_visible())
        page.click("#pilotNext")
        check(f"{label}: UTR in groups", "4321 · 8890 · 1128" in text("#pilotBig"))
        shot("4-copilot")
        page.click("#pilotClose")
        page.click('[data-demo="notice"]')
        clip = page.evaluate("navigator.clipboard.readText()")
        check(f"{label}: notice copied", "432188901128" in clip and "Reported on" in clip)
        check(f"{label}: scoreline", "voice turns" in text("#score"), text("#score"))
        shot("5-kit")
        page.reload(wait_until="networkidle")
        check(f"{label}: case survives reload", "9876543219" in text("#facts"))
        page.click('[data-demo="real"]')
        check(f"{label}: fake KYC is high risk", "High risk" in text("#verdict"))
        shot("6-real"); no_sideways_scroll("real")

        # A hostile shared "SMS" must be shown as text, never run.
        page.goto(URL + "#sms=" + "Rs.10%20debited%20%3Cimg%20src%3Dx%20onerror%3D%22window.pwned%3D1%22%3E%20OTP%20482913", wait_until="networkidle")
        page.wait_for_timeout(500)
        check(f"{label}: shared text cannot run script", page.evaluate("window.pwned") is None and page.locator("#notice img").count() == 0)
        check(f"{label}: shared OTP is masked", "482913" not in page.evaluate("localStorage.getItem('grandcheck.case')"))
        check(f"{label}: shared text removed from address bar", "#sms" not in page.url)
        check(f"{label}: shared SMS asks before changing a case", page.locator("#choice").is_visible() and page.locator("#choiceText img").count() == 0)
        page.click("#choiceCancel")

        # A second shared SMS must not wipe the case.
        page.click('[data-demo="reset"]'); page.click("#startBtn"); page.click("#onCallNo")
        page.fill("#smsBox", "Sent Rs.700.00 From HDFC Bank A/C *4521 To demo.fraud@upi On 28/11/26 Ref 432188900111"); page.click("#useSms")
        page.goto(URL + "#sms=Rs.1%20debited.%20Ref%20111111111111")
        check(f"{label}: second share asks first", page.locator("#choice").is_visible() and "432188900111" in text("#facts"))
        page.click("#choiceCancel")
        check(f"{label}: cancel keeps the case", "432188900111" in text("#facts") and "111111111111" not in text("#facts"))
        page.click('[data-demo="reset"]')

        # Installed-app sharing: the service worker receives the POST and no server sees the text.
        page.evaluate("navigator.serviceWorker.ready.then(() => 1)")
        until(page, "!!navigator.serviceWorker.controller")
        check(f"{label}: service worker active", True)
        page.evaluate("""() => { const f = document.createElement('form'); f.method = 'post'; f.action = '/share';
            f.enctype = 'multipart/form-data'; const i = document.createElement('input'); i.name = 'text';
            i.value = 'Sent Rs.900.00 From HDFC Bank A/C *4521 To demo.fraud@upi On 29/11/26 Ref 432188900000';
            f.append(i); document.body.append(f); f.submit(); }""")
        until(page, "document.querySelector('#facts')?.textContent.includes('432188900000')")
        check(f"{label}: share to app fills the case", "900" in text("#facts"))

        # The amount question: tap and typed answers.
        page.click('[data-demo="reset"]'); page.click('[data-demo="sms"]'); page.click('[data-demo="tamil"]')
        check(f"{label}: amount question shown", page.locator("#mismatch").is_visible() and "not sure" in text("#say"))
        shot("7-question"); no_sideways_scroll("amount question")
        page.click('[data-answer="unsure"]')
        check(f"{label}: not sure marks the amount", "not confirmed" in text("#facts"))
        page.click("#openPilot")
        check(f"{label}: call sheet says not confirmed", "Not confirmed" in text("#pilotBig"))
        page.click("#pilotClose")
        page.click('[data-answer="another"]')
        check(f"{label}: another keeps two payments", "2 payments" in text("#facts") and "96,500" in text("#facts"))
        page.click('[data-answer="same"]')
        check(f"{label}: a wrong tap can be changed", "96,500" not in text("#facts") and page.get_attribute('[data-answer="same"]', "aria-pressed") == "true")
        page.click('[data-answer="unsure"]')
        page.click("#tellCard summary"); page.fill("#typeBox", "same payment"); page.click("#typeBtn")
        check(f"{label}: typed answer resolves it", "not confirmed" not in text("#facts") and page.locator("#answerMic").is_hidden())
        page.click("#tellCard [data-installed]")
        check(f"{label}: installed card in case", "Do not reset" in text("#caseCards"))
        page.fill("#typeBox", "UPI autopay mandate also, sir asked me to dial star 401 star"); page.click("#typeBtn")
        check(f"{label}: forwarding and AutoPay cards", "##002#" in text("#caseCards") and "AutoPay" in text("#caseCards"))
        check(f"{label}: Elder Line link", page.get_attribute("a.elder", "href") == "tel:14567")
        shot("8-cards"); no_sideways_scroll("case cards")

        # Tab 2: code word, forwarding, warning and clean verdicts.
        page.click('[data-demo="reset"]'); page.click("#tabReal")
        page.click("#panelReal details summary >> nth=0")
        page.fill("#codeWord", "mango"); page.fill("#familyPhone", "98400 12345")
        page.fill("#msgBox", "Someone called saying my grandson is in hospital"); page.click("#checkBtn")
        check(f"{label}: family call is a warning", "Warning signs" in text("#verdict"), text("#verdict"))
        check(f"{label}: code word card with call button", "code word" in text("#realCards") and page.get_attribute("#realCards a.call", "href") == "tel:9840012345")
        check(f"{label}: code word hidden until opened", "mango" not in text("#realCards"))
        shot("9-family"); no_sideways_scroll("family card")
        page.fill("#msgBox", "Dial *401*9876543210# to confirm your parcel"); page.click("#checkBtn")
        check(f"{label}: forwarding trap is high risk", "High risk" in text("#verdict") and "##002#" in text("#realCards"))
        shot("10-forward"); no_sideways_scroll("forwarding card")
        page.fill("#msgBox", "Thatha, send me the photos when you are free"); page.click("#checkBtn")
        check(f"{label}: ordinary message has no scam signs", "No scam signs" in text("#verdict") and not text("#realCards").strip())
        page.click("#panelReal [data-installed]")
        check(f"{label}: installed card on tab 2", "Do not reset" in text("#realCards"))
        page.reload(wait_until="networkidle")
        check(f"{label}: code word survives reload", page.input_value("#codeWord") == "mango")

        # Tamil screen: no English-only lines on the path she uses.
        english = lambda sel: page.evaluate("""sel => [...document.querySelectorAll(sel)].flatMap(n => n.innerText.split('\\n'))
            .map(l => l.trim()).filter(l => /[A-Za-z]{3}/.test(l) && !/[\u0B80-\u0BFF]/.test(l))""", sel)
        # Names, numbers, bank names and brand words stay as they are.
        allowed = re.compile(r"^(GrandCheck.*|HDFC Bank|.*@.*|AD-MYBANK|Sent Rs.*|Dear .*|WhatsApp|UTR)$")
        left = lambda sel: [l for l in english(sel) if not allowed.match(l)]
        page.click('[data-demo="reset"]'); page.click("#uiTa")
        check(f"{label}: Tamil start screen", not left("#startScreen"), str(left("#startScreen")))
        page.click("#startBtn"); page.click("#onCallNo"); page.click("#useSms")
        check(f"{label}: Tamil toast", tamil(text("#toast")), text("#toast"))
        page.click('[data-demo="sms"]'); page.click('[data-demo="tamil"]')
        parts = ".steps, .clock h3, #clock1Text, #clock2Text, #clock2Time, #factsCard h2, #facts dt, #mismatch, #smsCard h2, #smsCard label, #kitCard h2, #kitCard h3, #kitCard h4, #kitCard .btn, #kitCard button.big, #progressCard h2, #progressCard p, #progressCard li, #progressRead"
        check(f"{label}: Tamil case screen", not left(parts), str(left(parts)))
        shot("11-tamil-case"); no_sideways_scroll("Tamil case")
        page.click('[data-answer="same"]'); page.click("#tabReal"); page.fill("#msgBox", "Share your OTP now"); page.click("#checkBtn")
        check(f"{label}: Tamil check screen", not left("#panelReal h2, #panelReal label, #panelReal button, #panelReal summary, #verdict"),
              str(left("#panelReal h2, #panelReal label, #panelReal button, #panelReal summary, #verdict")))
        shot("12-tamil-real"); no_sideways_scroll("Tamil check")
        page.click("#uiEn"); page.click('[data-demo="reset"]')

        context.set_offline(True)
        page.reload(wait_until="load")
        page.click('[data-demo="reset"]'); page.click('[data-demo="sms"]'); page.click('[data-demo="tamil"]')
        check(f"{label}: works with no network", "432188901128" in text("#facts"))
        context.set_offline(False)
        check(f"{label}: no console errors", not problems, "; ".join(problems[:3]))
        context.close()

    # The companion: what is left, plain-words messages, larger text.
    for label, size in (("desktop", {"width": 1366, "height": 800}), ("phone", {"width": 375, "height": 760})):
        context = browser.new_context(viewport=size)
        page = context.new_page()
        problems = []
        page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.on("dialog", lambda d: d.accept())
        page.goto(URL, wait_until="networkidle")
        text = lambda s: page.locator(s).inner_text()
        wide = lambda: page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        page.click('[data-demo="sms"]'); page.click('[data-demo="tamil"]'); page.click('[data-answer="same"]')
        check(f"{label}: progress starts at none", text("#progressRing") == "0/5" and "call 1930" in text("#progressCount"), text("#progressCard"))
        page.click('#progressList [data-step="called"]')
        check(f"{label}: marking a step moves to the next", text("#progressRing") == "1/5" and "notice" in text("#say"), text("#say"))
        page.click('#progressList [data-step="called"]')
        check(f"{label}: a step can be undone", text("#progressRing") == "0/5")
        page.click('#progressList [data-step="called"]')
        page.click("#tellCard summary"); page.fill("#typeBox", "அடுத்து என்ன?"); before = page.evaluate("JSON.parse(localStorage.getItem('grandcheck.case')).storyParts.length"); page.click("#typeBtn")
        check(f"{label}: asking what is left answers, and is not added to the story",
              "1 of 5 steps done" in text("#say") and page.evaluate("JSON.parse(localStorage.getItem('grandcheck.case')).storyParts.length") == before, text("#say"))
        page.locator("#evidence input").nth(0).check(); page.locator("#evidence input").nth(1).check()
        page.reload(wait_until="networkidle")
        check(f"{label}: progress and evidence survive a reload", text("#progressRing") == "1/5" and page.locator("#evidence input:checked").count() == 2)
        check(f"{label}: a returning case shows what is left near the top",
              page.evaluate("document.querySelector('.clocks').nextElementSibling.id") == "progressCard")
        for box in (2, 3): page.locator("#evidence input").nth(box).check()
        check(f"{label}: all evidence ticks finish that step", text("#progressRing") == "2/5")
        href = page.get_attribute("#familyBtn", "href")
        from urllib.parse import unquote
        check(f"{label}: family message has Tamil and English", "FRAUD ALERT" in unquote(href) and "அடுத்தது" in unquote(href))
        page.screenshot(path=str(SHOTS / f"{label}-13-progress.png"), full_page=True)

        page.click('[data-demo="reset"]'); page.click("#tabReal")
        page.fill("#msgBox", "Sent Rs.900.00 From HDFC Bank A/C *4521 To shop@upi On 29/11/26 at 10:42 Ref 432188900222"); page.click("#checkBtn")
        check(f"{label}: bank message explained", "900 rupees left your HDFC Bank account" in text("#verdict") and "does not prove" in text("#verdict"), text("#verdict"))
        page.screenshot(path=str(SHOTS / f"{label}-14-explained.png"), full_page=True)
        page.click("#verdict button.danger")
        check(f"{label}: unknown payment goes into the case with its SMS", page.locator("#caseScreen").is_visible() and "432188900222" in text("#facts"))
        page.click("#tabReal"); page.fill("#msgBox", "This is CBI police. Digital arrest. Send money now."); page.click("#checkBtn")
        check(f"{label}: risky message says why", "Why?" in text("#verdict") and "act like the police" in text("#verdict"), text("#verdict"))

        page.click("#textSize")
        big = page.evaluate("parseFloat(getComputedStyle(document.body).fontSize)")
        check(f"{label}: larger text", big > 20 and page.get_attribute("#textSize", "aria-pressed") == "true", str(big))
        for tab in ("#tabCheated", "#tabReal"):
            page.click(tab); check(f"{label}: no sideways scroll with larger text ({tab})", wide() <= 0, f"{wide()}px")
        page.click("#uiTa"); check(f"{label}: no sideways scroll with larger Tamil text", wide() <= 0, f"{wide()}px")
        page.reload(wait_until="networkidle")
        check(f"{label}: larger text survives a reload", page.get_attribute("#textSize", "aria-pressed") == "true")
        page.click("#textSize"); page.click("#uiEn")
        check(f"{label}: text back to normal", page.evaluate("parseFloat(getComputedStyle(document.body).fontSize)") < 20)
        if label == "phone":
            check("phone: rules are folded until asked", page.locator("#trace").is_hidden())
            page.click("#traceToggle"); check("phone: rules open", page.get_attribute("#traceToggle", "aria-expanded") == "true")
            switch, size_button = page.locator(".langswitch").bounding_box(), page.locator("#textSize").bounding_box()
            check("phone: A+ sits beside the language switch", abs(switch["y"] - size_button["y"]) < 8, f"{switch} {size_button}")
        check(f"{label}: no console errors on the new screens", not problems, "; ".join(problems[:3]))
        context.close()

    # Voice problems, played by a stand-in speech engine: real voices and microphones differ by device.
    fake = """({ voices, mic, ui }) => {
        window.__spoken = []; window.__speakMs = 20; window.__mic = mic;
        const events = new EventTarget(); let list = [], speaking = null;
        window.__loadVoices = langs => { list = langs.map(lang => ({ lang })); events.dispatchEvent(new Event('voiceschanged')); };
        Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
            getVoices: () => list,
            speak: u => { speaking = u; window.__spoken.push({ text: u.text, lang: u.lang }); setTimeout(() => u.onend && u.onend(), window.__speakMs); },
            cancel: () => { const u = speaking; speaking = null; u && u.onend && u.onend(); },
            addEventListener: (...a) => events.addEventListener(...a), removeEventListener: (...a) => events.removeEventListener(...a) } });
        window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
        class Recognition {
            start() { if (window.__mic !== 'hang') setTimeout(() => { this.onerror({ error: window.__mic }); this.onend(); }, 20); }
            stop() { this.onend(); }
        }
        for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
            Object.defineProperty(window, name, { configurable: true, value: mic === 'none' ? undefined : Recognition });
        if (voices) window.__loadVoices(voices);
        if (!sessionStorage.getItem('seeded')) { localStorage.setItem('grandcheck.ui', ui); sessionStorage.setItem('seeded', '1'); }
    }"""

    def voice_page(voices=("en-IN", "ta-IN"), mic="hang", ui="en"):
        import json
        context = browser.new_context(viewport={"width": 375, "height": 760})
        arg = json.dumps({"voices": list(voices) if voices is not None else None, "mic": mic, "ui": ui})
        context.add_init_script(f"({fake})({arg})")
        page = context.new_page()
        problems = []
        page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.goto(URL, wait_until="load")
        return context, page, problems


    spoken = lambda page: page.evaluate("window.__spoken")
    focused = lambda page: page.evaluate("document.activeElement.id || document.activeElement.dataset.answer || ''")
    squash = lambda s: " ".join(s.split())

    # What a real microphone hears has no English subtitle; nothing may appear in its place.
    context, page, problems = voice_page()
    stray = lambda: re.findall("(?<![A-Za-z])(?:null|undefined|NaN)(?![A-Za-z])", page.evaluate("document.body.innerText"))
    page.click("#startBtn"); page.click("#onCallNo")
    page.evaluate("document.querySelector('#typeBox').closest('details')?.setAttribute('open', '')")
    page.fill("#typeBox", "I sent 48 thousand to a caller"); page.click("#typeBtn")
    check("voice: her own words are shown with nothing stray", "48 thousand" in page.locator("#heard").inner_text() and not stray(), str(stray()) + page.locator("#heard").inner_text())
    page.click("#tabReal"); page.fill("#msgBox", "See you at dinner tonight"); page.click("#checkBtn")
    check("voice: a message with nothing to explain shows nothing stray", page.locator("#verdict").is_visible() and page.locator("#verdict .why").count() == 0 and not stray(), page.locator("#verdict").inner_text())
    context.close()

    context, page, problems = voice_page(voices=None, ui="ta")
    page.click("#startBtn")
    early = spoken(page)
    page.evaluate("window.__loadVoices(['en-IN', 'ta-IN'])")
    until(page, "window.__spoken.length > 0")
    check("voice: first line waits for the voice list, then speaks Tamil", early == [] and spoken(page)[0]["lang"] == "ta-IN", str(spoken(page)[:1]))
    check("voice: start screen reports the Tamil voice", page.get_attribute("#voiceCheck", "data-found") == "true")
    page.click("#onCallNo"); page.wait_for_timeout(400)
    page.evaluate("window.__spoken = []")
    page.click('[data-demo="sms"]'); page.wait_for_timeout(500); page.evaluate("window.__spoken = []")
    page.click('[data-demo="tamil"]'); page.wait_for_timeout(1000)
    parts = spoken(page)
    shown = page.locator("#say .ui-ta").inner_text()
    check("voice: long reply spoken in short parts", len(parts) > 2 and all(len(p["text"]) <= 120 for p in parts), str([len(p["text"]) for p in parts]))
    check("voice: every part spoken, in order", squash(" ".join(p["text"] for p in parts)) == squash(shown), str(parts)[:300])
    page.evaluate("window.__spoken = []; window.__speakMs = 800")
    page.click('[data-answer="unsure"]'); until(page, "window.__spoken.length === 1")
    page.click("#micBtn"); page.wait_for_timeout(2000)
    check("voice: tapping the mic stops the rest of the reply", len(spoken(page)) == 1, str(spoken(page)))
    check("voice: no console errors", not problems, "; ".join(problems[:3]))
    context.close()

    context, page, problems = voice_page(voices=("en-IN",), ui="ta")
    page.wait_for_selector("#voiceCheck[data-found='false']", timeout=5000)
    page.locator("#startScreen").screenshot(path=str(SHOTS / "voice-1-no-tamil.png"))
    page.click("#startBtn"); until(page, "window.__spoken.length > 0")
    check("voice: no Tamil voice speaks English and says so", spoken(page)[0]["lang"] == "en-IN" and page.locator("#voiceBadge").is_visible())
    context.close()

    context, page, problems = voice_page(mic="none")
    check("voice: unsupported browser is told at the start", page.locator("#browserNote").is_visible() and "does not work in this browser" in page.locator("#browserNote").inner_text())
    page.screenshot(path=str(SHOTS / "voice-2-unsupported.png"))
    page.click("#startBtn"); page.click("#onCallNo"); page.click("#micBtn")
    check("voice: unsupported mic opens the typing box", focused(page) == "typeBox" and "Type here" in page.locator("#say").inner_text(), focused(page))
    check("voice: browser note stays after a reply", page.locator("#browserNote").is_visible())
    page.fill("#typeBox", "I sent 500 rupees"); page.click("#typeBtn")
    check("voice: typing still works", "500" in page.locator("#facts").inner_text())
    page.click("#tabReal"); page.click("#msgMic")
    check("voice: unsupported mic on tab 2 goes to the message box", focused(page) == "msgBox", focused(page))
    check("voice: no console errors without speech input", not problems, "; ".join(problems[:3]))
    context.close()

    context, page, problems = voice_page(mic="not-allowed")
    check("voice: no browser note when voice is supported", page.locator("#browserNote").is_hidden())
    page.click('[data-demo="sms"]'); page.click("#ackMic")
    page.wait_for_selector("#say:has-text('permission is off')", timeout=3000)
    check("voice: blocked mic goes to the acknowledgement box", focused(page) == "ackBox", focused(page))
    page.click('[data-demo="tamil"]'); page.click("#answerMic"); page.wait_for_timeout(200)
    check("voice: blocked mic on the amount question points to the buttons", focused(page) == "same" and "answer buttons" in page.locator("#say").inner_text(), focused(page))
    page.click("#micBtn"); page.wait_for_timeout(200)
    check("voice: blocked mic opens the typing box", focused(page) == "typeBox" and page.locator("#micBtn.listening").count() == 0, focused(page))
    page.screenshot(path=str(SHOTS / "voice-3-blocked.png"))
    context.set_offline(True)
    page.wait_for_selector("#browserNote:not([hidden])", timeout=3000)
    page.click("#micBtn"); page.wait_for_timeout(200)
    check("voice: offline is explained and typing offered", "No internet" in page.locator("#browserNote").inner_text() and "No internet" in page.locator("#say").inner_text() and focused(page) == "typeBox")
    context.set_offline(False)
    page.wait_for_selector("#browserNote", state="hidden", timeout=3000)
    check("voice: offline note clears when back online", page.locator("#browserNote").is_hidden())
    context.close()
    browser.close()

print(f"\n{sum(results)}/{len(results)} checks passed. Screenshots in {SHOTS.resolve()}")
sys.exit(0 if all(results) else 1)
