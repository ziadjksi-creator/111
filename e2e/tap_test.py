"""Two-finger tap toggles toolbars, side taps still turn pages, centre is wider (real Chrome touch events). Harness on :4173."""
import time
from playwright.sync_api import sync_playwright
BASE = "http://127.0.0.1:4173"
fails = []
def check(n, c, d=""):
    print(("PASS " if c else "FAIL ") + n + (f"  [{d}]" if d else ""))
    if not c: fails.append(n)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 400, "height": 780}, device_scale_factor=2, has_touch=True, is_mobile=True)
    p = ctx.new_page()
    p.goto(f"{BASE}/?pdf=/books/book300.pdf")
    t0 = time.time()
    while time.time() - t0 < 30 and not p.evaluate("!!(window.__ready||window.__error)"): p.wait_for_timeout(100)
    p.evaluate("window.__reader.setMode('paged'); window.__taps=[]; window.__reader.flip.rtl=false; window.__reader.onTap=r=>window.__taps.push(r); 0")
    p.wait_for_timeout(1200)
    cdp = ctx.new_cdp_session(p)
    def touch(kind, pts):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y, "id": i} for i, (x, y) in enumerate(pts)]})
    def tap(x, y=400):
        touch("touchStart", [(x, y)]); p.wait_for_timeout(40); touch("touchEnd", []); p.wait_for_timeout(120)
    tap(200); tap(120); tap(300); tap(60); tap(340)
    taps = p.evaluate("window.__taps")
    check("tap at 50% centre, 30% and 75% -> centre, centre, right?", taps[:3] == ["center", "center", "right"], str(taps))
    check("tap at 15%/85% -> left/right", taps[3:] == ["left", "right"], str(taps))
    p.evaluate("window.__taps.length=0")
    touch("touchStart", [(150, 400), (250, 400)]); p.wait_for_timeout(60); touch("touchEnd", []); p.wait_for_timeout(150)
    check("two-finger tap -> centre (toolbars)", p.evaluate("window.__taps") == ["center"], str(p.evaluate("window.__taps")))
    p.evaluate("window.__taps.length=0")
    touch("touchStart", [(150, 400), (250, 400)])
    for i in range(1, 7): touch("touchMove", [(150 - 10 * i, 400), (250 + 10 * i, 400)]); p.wait_for_timeout(16)
    touch("touchEnd", []); p.wait_for_timeout(150)
    check("two-finger spread (zoom) does NOT toggle toolbars", p.evaluate("window.__taps") == [], str(p.evaluate("window.__taps")))
    b.close()
print("FAILED: " + ", ".join(fails) if fails else "ALL PASSED")
raise SystemExit(1 if fails else 0)
