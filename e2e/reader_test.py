"""Drives PdfReader in real Chrome (mobile emulation). Run: python3 e2e/reader_test.py"""
import json, sys, time
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
fails, errors, notfound = [], [], []

def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail else ""))
    if not cond: fails.append(name)

def stats(p): return p.evaluate("window.__reader.stats()")
def dom_pages(p): return p.evaluate("document.querySelectorAll('.pdf-page').length")
def canvases(p): return p.evaluate("document.querySelectorAll('.pdf-page canvas').length")
def settle(p, ms=700): p.wait_for_timeout(ms)

def open_book(browser, name):
    ctx = browser.new_context(viewport={"width": 390, "height": 780}, device_scale_factor=2.75, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("response", lambda r: notfound.append(r.url) if r.status == 404 else None)
    page.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    page.goto(f"{BASE}/?pdf=/books/{name}")
    # poll with evaluate(): wait_for_function uses eval, which the app CSP (correctly) forbids
    t0 = time.time()
    while time.time() - t0 < 30 and not page.evaluate("!!(window.__ready || window.__error)"):
        page.wait_for_timeout(100)
    err = page.evaluate("window.__error")
    if err: raise SystemExit(f"open failed: {err}")
    settle(page, 1200)
    return ctx, page

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--enable-precise-memory-info"], headless=True)

    # ---------- 300 pages, mixed sizes ----------
    ctx, p = open_book(browser, "book300.pdf")
    s = stats(p)
    check("opens 300-page book", s["pages"] == 300, f"pages={s['pages']}")
    check("first screen rendered", canvases(p) >= 1, f"canvases={canvases(p)}")
    check("DOM is virtualized at start", dom_pages(p) <= 12, f"dom pages={dom_pages(p)}")

    # a rendered canvas must not be blank
    nonblank = p.evaluate("""() => { const c=document.querySelector('.pdf-page canvas'); const x=c.getContext('2d');
        const d=x.getImageData(0,0,c.width,c.height).data; let dark=0; for(let i=0;i<d.length;i+=4*50){ if(d[i]<100) dark++; } return dark; }""")
    check("canvas has visible content (not blank)", nonblank > 20, f"dark samples={nonblank}")

    # scroll through the whole book in big steps; DOM + canvases must stay bounded, heap must stay flat
    heap_start = stats(p)["heapMB"]
    max_dom = max_can = 0
    total = p.evaluate("document.querySelector('.pdf-content').scrollHeight")
    y = 0
    steps = 0
    while y < total and steps < 400:
        y += 900
        p.evaluate(f"document.getElementById('r').scrollTop = {y}")
        p.wait_for_timeout(60)
        max_dom = max(max_dom, dom_pages(p)); max_can = max(max_can, canvases(p))
        steps += 1
    settle(p, 1000)
    s = stats(p)
    check("DOM stays bounded while scrolling 300 pages", max_dom <= 14, f"max dom pages={max_dom}")
    check("canvases stay bounded (released when far)", max_can <= 12, f"max canvases={max_can}")
    check("reached the end of the book", s["pages"] == 300 and p.evaluate("window.__reader.page") >= 295, f"page={p.evaluate('window.__reader.page')}")
    heap_end = s["heapMB"]
    check("JS heap flat after scrolling the whole book", heap_end is not None and heap_end - heap_start < 40, f"{heap_start}MB -> {heap_end}MB")
    print("INFO scroll stats:", json.dumps(s))

    # go to page, jump label
    p.evaluate("window.__reader.goTo(150)"); settle(p, 800)
    check("goTo(150) lands on page 150", abs(p.evaluate("window.__reader.page") - 150) <= 1, f"page={p.evaluate('window.__reader.page')}")
    check("target page is rendered after jump", canvases(p) >= 1)

    # zoom
    p.evaluate("window.__reader.setZoom(2.5)"); settle(p, 900)
    check("zoom 2.5x keeps canvases bounded", canvases(p) <= 12, f"canvases={canvases(p)}")
    check("zoom level recorded", abs(p.evaluate("window.__reader.zoomLevel") - 2.5) < 1e-6)
    pg = p.evaluate("window.__reader.page")
    check("zoom keeps reading position (±2 pages)", abs(pg - 150) <= 2, f"page={pg}")
    p.evaluate("window.__reader.fitWidth()"); settle(p, 700)
    check("fit width resets zoom", abs(p.evaluate("window.__reader.zoomLevel") - 1) < 1e-6)

    # paged mode
    p.evaluate("window.__reader.setMode('paged')"); settle(p, 900)
    pg = p.evaluate("window.__reader.page")
    p.evaluate("window.__reader.next()"); settle(p, 700)
    check("paged mode: next() advances one page", p.evaluate("window.__reader.page") == pg + 1, f"{pg} -> {p.evaluate('window.__reader.page')}")
    p.evaluate("window.__reader.prev()"); settle(p, 600)
    check("paged mode: prev() goes back", p.evaluate("window.__reader.page") == pg)
    p.evaluate("window.__reader.setMode('continuous')"); settle(p, 800)
    check("back to continuous keeps position (±2)", abs(p.evaluate("window.__reader.page") - pg) <= 2)

    # dark filter is a CSS-only toggle
    p.evaluate("window.__reader.setFilter('dark')")
    check("dark filter applied", p.evaluate("document.getElementById('r').dataset.filter") == "dark")

    # resize (rotation) keeps position
    p.set_viewport_size({"width": 780, "height": 390}); settle(p, 1200)
    check("rotation keeps position (±3 pages)", abs(p.evaluate("window.__reader.page") - pg) <= 3, f"page={p.evaluate('window.__reader.page')}")
    ctx.close()

    # ---------- 1000 pages ----------
    ctx, p = open_book(browser, "book1000.pdf")
    check("opens 1000-page book", stats(p)["pages"] == 1000)
    for target in (500, 900, 1000, 1):
        p.evaluate(f"window.__reader.goTo({target})"); settle(p, 700)
        pg = p.evaluate("window.__reader.page")
        check(f"1000p: goTo({target})", abs(pg - target) <= 1, f"page={pg}")
        check(f"1000p: bounded after jump to {target}", dom_pages(p) <= 14 and canvases(p) <= 12, f"dom={dom_pages(p)} canvases={canvases(p)}")
    # rapid scroll burst (fling) must not leave stale canvases behind
    for i in range(40):
        p.evaluate(f"document.getElementById('r').scrollTop = {i*7000}")
        p.wait_for_timeout(16)
    settle(p, 1500)
    check("1000p: after fling, canvases bounded", canvases(p) <= 12, f"canvases={canvases(p)}")
    check("1000p: heap sane", (stats(p)["heapMB"] or 0) < 300, f"heap={stats(p)['heapMB']}MB")
    ctx.close()
    browser.close()

notfound = [u for u in notfound if not u.endswith("favicon.ico")]
print("404s:", notfound)
real_errors = [e for e in errors if not e.startswith("Failed to load resource") or notfound]
check("no console/page errors", not real_errors, "; ".join(real_errors[:3]))
print(f"\n{len(fails)} failed" if fails else "\nALL PASSED")
sys.exit(1 if fails else 0)
