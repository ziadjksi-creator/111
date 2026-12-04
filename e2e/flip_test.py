"""Page-turn check in real Chrome: animation plays, lands on the right page, swipe + direction work. Needs the harness preview on :4173."""
import time
from playwright.sync_api import sync_playwright
BASE = "http://127.0.0.1:4173"
fails = []
def check(n, c, d=""):
    print(("PASS " if c else "FAIL ") + n + (f"  [{d}]" if d else ""))
    if not c: fails.append(n)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"], headless=True)
    ctx = b.new_context(viewport={"width": 390, "height": 780}, device_scale_factor=2, has_touch=True, is_mobile=True)
    p = ctx.new_page()
    errs = []
    p.on("pageerror", lambda e: errs.append(str(e)))
    p.goto(f"{BASE}/?pdf=/books/book300.pdf")
    t0 = time.time()
    while time.time() - t0 < 30 and not p.evaluate("!!(window.__ready||window.__error)"): p.wait_for_timeout(100)
    p.evaluate("window.__reader.setMode('paged')"); p.wait_for_timeout(1200)
    page = lambda: p.evaluate("window.__reader.page")
    sheets = lambda: p.evaluate("document.querySelectorAll('.flip-sheet').length")
    check("paged mode starts at page 1", page() == 1)

    p.evaluate("window.__reader.next()"); p.wait_for_timeout(140)
    check("flip sheet exists mid-animation", sheets() == 1)
    p.screenshot(path="/tmp/flip_mid.png")
    p.wait_for_timeout(500)
    check("sheet removed after animation", sheets() == 0)
    check("landed on page 2", page() == 2, str(page()))

    p.evaluate("window.__reader.prev()"); p.wait_for_timeout(140)
    check("backward flip sheet exists", sheets() == 1)
    p.screenshot(path="/tmp/flip_back_mid.png")
    p.wait_for_timeout(500)
    check("backward lands on page 1", page() == 1 and sheets() == 0, f"page={page()} sheets={sheets()}")

    # rapid taps must not desync or leak sheets
    for _ in range(5): p.evaluate("window.__reader.next()"); p.wait_for_timeout(40)
    p.wait_for_timeout(700)
    check("5 rapid next() -> page 6, no leaked sheets", page() == 6 and sheets() == 0, f"page={page()} sheets={sheets()}")

    # swipe via CDP touch events: LTR forward = swipe left
    cdp = ctx.new_cdp_session(p)
    def swipe(x0, x1, y=400):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x0, "y": y}]})
        for i in range(1, 6):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x0 + (x1 - x0) * i / 5, "y": y}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        p.wait_for_timeout(700)
    swipe(300, 80)
    check("LTR: swipe left -> next page", page() == 7, str(page()))
    swipe(80, 300)
    check("LTR: swipe right -> previous page", page() == 6, str(page()))
    p.evaluate("window.__reader.flip.rtl = true")
    swipe(80, 300)
    check("RTL: swipe right -> next page", page() == 7, str(page()))
    swipe(300, 80)
    check("RTL: swipe left -> previous page", page() == 6, str(page()))

    # disabled animation = instant
    p.evaluate("window.__reader.flip.enabled = false; window.__reader.next()"); p.wait_for_timeout(100)
    check("flip disabled: no sheet, page advanced", sheets() == 0 and page() == 7, f"page={page()}")
    # edges
    p.evaluate("window.__reader.flip.enabled = true; window.__reader.goTo(1)"); p.wait_for_timeout(500)
    p.evaluate("window.__reader.prev()"); p.wait_for_timeout(500)
    check("prev on first page does nothing", page() == 1 and sheets() == 0)
    check("no page errors", not errs, str(errs))
    b.close()
print("\nFAILED: " + ", ".join(fails) if fails else "\nALL PASS")
raise SystemExit(1 if fails else 0)
