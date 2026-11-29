"""Browser check of the whole judge path. Optional (needs Python Playwright).

Start the app with `docker compose up`, then:  python tests/e2e.py [screenshot-folder]
"""
import os
import re
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "http://localhost:8080/")
SHOTS = Path(sys.argv[1] if len(sys.argv) > 1 else "screenshots")
SHOTS.mkdir(parents=True, exist_ok=True)
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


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
        page.wait_for_function("!!navigator.serviceWorker.controller", timeout=8000)
        check(f"{label}: service worker active", True)
        page.evaluate("""() => { const f = document.createElement('form'); f.method = 'post'; f.action = '/share';
            f.enctype = 'multipart/form-data'; const i = document.createElement('input'); i.name = 'text';
            i.value = 'Sent Rs.900.00 From HDFC Bank A/C *4521 To demo.fraud@upi On 29/11/26 Ref 432188900000';
            f.append(i); document.body.append(f); f.submit(); }""")
        page.wait_for_function("document.querySelector('#facts')?.textContent.includes('432188900000')", timeout=8000)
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
        parts = ".steps, .clock h3, #clock1Text, #clock2Text, #clock2Time, #factsCard h2, #facts dt, #mismatch, #smsCard h2, #smsCard label, #kitCard h2, #kitCard h3, #kitCard h4, #kitCard .btn, #kitCard button.big"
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
    browser.close()

print(f"\n{sum(results)}/{len(results)} checks passed. Screenshots in {SHOTS.resolve()}")
sys.exit(0 if all(results) else 1)
