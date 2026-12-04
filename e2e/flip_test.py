"""Corner page-curl in real Chrome: full-screen sheets, drag-driven curl, release logic, RTL, edges.
Needs the harness preview on :4173 (see DEV.md)."""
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
    p.on("console", lambda m: errs.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    notfound = []
    p.on("response", lambda r: notfound.append(r.url) if r.status == 404 and "favicon" not in r.url else None)
    p.goto(f"{BASE}/?pdf=/books/book300.pdf")
    t0 = time.time()
    while time.time() - t0 < 30 and not p.evaluate("!!(window.__ready||window.__error)"): p.wait_for_timeout(100)
    p.evaluate("window.__reader.setMode('paged')"); p.wait_for_timeout(1500)
    page = lambda: p.evaluate("window.__reader.page")
    ink = lambda: p.evaluate("""() => { const c=document.querySelector('.curl-canvas'); const x=c.getContext('2d');
        const d=x.getImageData(0,0,c.width,c.height).data; let dark=0; for(let i=0;i<d.length;i+=4*40){ if(d[i]<90) dark++; } return dark; }""")
    cdp = ctx.new_cdp_session(p)
    def touch(kind, x, y):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [] if kind == "touchEnd" else [{"x": x, "y": y}]})
    def drag(x0, x1, y0=600, y1=600, hold=0, steps=8):
        touch("touchStart", x0, y0)
        for i in range(1, steps + 1): touch("touchMove", x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); p.wait_for_timeout(16)
        if hold: p.wait_for_timeout(hold)

    full = p.evaluate("(() => { const c=document.querySelector('.curl-canvas'); const h=document.getElementById('host'); return [c.clientWidth===h.clientWidth && c.clientHeight===h.clientHeight, c.width, c.height]})()")
    check("curl canvas covers the whole viewport", full[0], str(full))
    check("page 1 shows ink (not blank)", ink() > 15, f"ink={ink()}")
    check("old scroller hidden in paged mode", p.evaluate("getComputedStyle(document.getElementById('r')).visibility") == "hidden")

    # programmatic next with the curl animation
    p.evaluate("window.__reader.next()"); p.wait_for_timeout(170)
    p.screenshot(path="/tmp/curl_auto_mid.png")
    p.wait_for_timeout(700)
    check("next(): lands on page 2", page() == 2, str(page()))
    check("page 2 shows ink", ink() > 15)

    # finger drag: hold mid-way, screenshot, then release to complete
    drag(340, 150, 700, 480, hold=120)
    p.screenshot(path="/tmp/curl_drag_mid.png")
    check("mid-drag: page not committed yet", page() == 2, str(page()))
    touch("touchEnd", 0, 0); p.wait_for_timeout(700)
    check("release past threshold: turns to page 3", page() == 3, str(page()))

    # short drag then release: springs back
    drag(340, 300, 700, 700)
    touch("touchEnd", 0, 0); p.wait_for_timeout(600)
    check("short drag springs back (still page 3)", page() == 3, str(page()))

    # backward drag (finger moves right): previous page returns over the current one
    drag(60, 330, 600, 560, hold=120)
    p.screenshot(path="/tmp/curl_back_mid.png")
    touch("touchEnd", 0, 0); p.wait_for_timeout(700)
    check("backward drag: back to page 2", page() == 2, str(page()))

    # fast flick completes even with a short distance
    touch("touchStart", 330, 650); touch("touchMove", 300, 640); p.wait_for_timeout(10); touch("touchMove", 215, 630); p.wait_for_timeout(10); touch("touchMove", 170, 620)
    touch("touchEnd", 0, 0); p.wait_for_timeout(700)
    check("flick completes the turn", page() == 3, str(page()))

    # taps are reported by region (ReaderView decides what they do)
    p.evaluate("(() => { window.__taps = []; window.__reader.onTap = (r) => { window.__taps.push(r); }; })()")
    touch("touchStart", 360, 400); touch("touchEnd", 0, 0); p.wait_for_timeout(200)
    touch("touchStart", 30, 400); touch("touchEnd", 0, 0); p.wait_for_timeout(200)
    touch("touchStart", 195, 400); touch("touchEnd", 0, 0); p.wait_for_timeout(200)
    taps = p.evaluate("window.__taps")
    check("taps reported as right / left / center", taps == ["right", "left", "center"], str(taps))
    check("taps did not change the page", page() == 3, str(page()))

    # rapid next() calls must not skip or desync
    for _ in range(5): p.evaluate("window.__reader.next()"); p.wait_for_timeout(50)
    p.wait_for_timeout(1500)
    check("5 rapid next() -> page 8", page() == 8, str(page()))

    # RTL: spine on the right, swipe right turns forward
    p.evaluate("window.__reader.flip.rtl = true; window.__reader.syncFlip()"); p.wait_for_timeout(500)
    check("RTL page still has ink", ink() > 15)
    drag(60, 330, 700, 560, hold=100)
    p.screenshot(path="/tmp/curl_rtl_mid.png")
    touch("touchEnd", 0, 0); p.wait_for_timeout(700)
    check("RTL: swipe right -> next page", page() == 9, str(page()))
    p.evaluate("window.__reader.flip.rtl = false; window.__reader.syncFlip()"); p.wait_for_timeout(400)

    # jump + edges
    p.evaluate("window.__reader.goTo(300)"); p.wait_for_timeout(800)
    p.evaluate("window.__reader.next()"); p.wait_for_timeout(600)
    check("next on last page does nothing", page() == 300, str(page()))
    p.evaluate("window.__reader.goTo(1)"); p.wait_for_timeout(800)
    p.evaluate("window.__reader.prev()"); p.wait_for_timeout(600)
    check("prev on first page does nothing", page() == 1)

    # filters
    p.evaluate("window.__reader.setFilter('dark')"); p.wait_for_timeout(1200)
    dark_corner = p.evaluate("(() => { const c=document.querySelector('.curl-canvas'); const d=c.getContext('2d').getImageData(2,2,1,1).data; return d[0]})()")
    check("dark filter paints dark paper", dark_corner < 60, str(dark_corner))
    p.screenshot(path="/tmp/curl_dark.png")
    p.evaluate("window.__reader.setFilter('none')"); p.wait_for_timeout(800)

    # animation off = instant
    p.evaluate("window.__reader.flip.enabled = false; window.__reader.syncFlip(); window.__reader.next()"); p.wait_for_timeout(250)
    check("animation disabled: instant page change", page() == 2, str(page()))

    # back to continuous and again
    p.evaluate("window.__reader.setMode('continuous')"); p.wait_for_timeout(900)
    check("continuous mode restored, curl canvas removed", p.evaluate("document.querySelectorAll('.curl-canvas').length") == 0 and page() == 2, str(page()))
    s = p.evaluate("window.__reader.stats()")
    check("no page errors / 404s", not errs and not notfound, str((errs + notfound)[:3]))
    b.close()
print("\nFAILED: " + ", ".join(fails) if fails else "\nALL PASS")
raise SystemExit(1 if fails else 0)
