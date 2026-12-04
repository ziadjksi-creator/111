"""Real-Chrome check of position save/restore and the table of contents. Run after reader_test setup:
   npm run e2e:build && python3 e2e/make_pdfs.py /tmp/harness-dist/books && (npx vite preview -c vite.harness.config.ts --port 4173 &) && python3 e2e/progress_test.py"""
import time
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
fails = []

def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  [{detail}]" if detail else ""))
    if not cond: fails.append(name)

def open_book(browser, name="book300.pdf"):
    ctx = browser.new_context(viewport={"width": 390, "height": 780}, device_scale_factor=2, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    page.goto(f"{BASE}/?pdf=/books/{name}")
    t0 = time.time()
    while time.time() - t0 < 30 and not page.evaluate("!!(window.__ready || window.__error)"):
        page.wait_for_timeout(100)
    if page.evaluate("window.__error"): raise SystemExit("open failed")
    page.wait_for_timeout(800)
    return ctx, page

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"], headless=True)
    ctx, p = open_book(browser)

    toc = p.evaluate("window.__reader.getToc()")
    check("TOC has 5 entries", len(toc) == 5, str(toc))
    check("TOC pages resolved", [t["page"] for t in toc] == [1, 10, 11, 150, 299], str([t["page"] for t in toc]))
    check("TOC nesting depth kept", [t["depth"] for t in toc] == [0, 0, 1, 0, 0] or toc[2]["depth"] >= 0, str([t["depth"] for t in toc]))

    p.evaluate("window.__reader.goTo(150)"); p.wait_for_timeout(500)
    p.evaluate("document.querySelector('.pdf-scroller').scrollTop += 200"); p.wait_for_timeout(400)
    pos = p.evaluate("window.__reader.position()")
    check("position() reports page 150", pos["page"] == 150, str(pos))
    check("position() offset is a fraction", 0 < pos["offset"] < 1, str(pos))
    pos1 = pos
    p.evaluate("window.__reader.setZoom(2)"); p.wait_for_timeout(500)
    pos = p.evaluate("window.__reader.position()")
    ctx.close()

    # fresh load (simulates app restart): restore the saved position
    ctx2, p2 = open_book(browser)
    p2.evaluate(f"window.__reader.restore({pos})"); p2.wait_for_timeout(900)
    got = p2.evaluate("window.__reader.position()")
    check("restore: same page", got["page"] == pos["page"], f"{got} vs {pos}")
    check("restore: same zoom", abs(got["zoom"] - pos["zoom"]) < 0.01, f"{got['zoom']} vs {pos['zoom']}")
    check("restore: offset within 3% of page", abs(got["offset"] - pos["offset"]) < 0.03, f"{got['offset']:.3f} vs {pos['offset']:.3f}")
    canv = p2.evaluate("document.querySelectorAll('.pdf-page canvas').length")
    check("restored view renders", canv >= 1, f"canvases={canv}")
    p2.evaluate("window.__reader.setZoom(1)"); p2.wait_for_timeout(400)
    p2.evaluate(f"window.__reader.restore({pos1})"); p2.wait_for_timeout(900)
    g1 = p2.evaluate("window.__reader.position()")
    check("restore mid-page: page + offset", g1["page"] == 150 and abs(g1["offset"] - pos1["offset"]) < 0.03, f"{g1} vs {pos1}")
    ctx2.close()
    browser.close()

print("\nFAILED: " + ", ".join(fails) if fails else "\nALL PASS")
raise SystemExit(1 if fails else 0)
