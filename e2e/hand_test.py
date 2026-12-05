"""Hand control in real Chrome (fake camera): MediaPipe loads under the real CSP, the camera starts/stops cleanly,
and paged-mode zoom works (pinch with two touches). Gesture *logic* is covered by unit tests; no real hand is available here.
Needs the harness preview on :4173 (see DEV.md)."""
import time
from playwright.sync_api import sync_playwright
BASE = "http://127.0.0.1:4173"
fails = []
def check(n, c, d=""):
    print(("PASS " if c else "FAIL ") + n + (f"  [{d}]" if d else ""))
    if not c: fails.append(n)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=[
        "--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
        "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    ctx = b.new_context(viewport={"width": 390, "height": 780}, device_scale_factor=2, has_touch=True, is_mobile=True,
                        permissions=["camera"])
    p = ctx.new_page()
    errs, bad = [], []
    p.on("pageerror", lambda e: errs.append(str(e)))
    p.on("console", lambda m: errs.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    p.on("response", lambda r: bad.append(r.url) if r.status >= 400 and "favicon" not in r.url else None)
    p.goto(f"{BASE}/?pdf=/books/book300.pdf")
    t0 = time.time()
    while time.time() - t0 < 30 and not p.evaluate("!!(window.__ready||window.__error)"): p.wait_for_timeout(100)
    p.evaluate("window.__reader.setMode('paged')"); p.wait_for_timeout(1200)

    # ---- paged zoom ----
    z = lambda: p.evaluate("window.__reader.zoomLevel")
    p.evaluate("window.__reader.setZoom(2, {x:195,y:390})"); p.wait_for_timeout(200)
    check("paged zoom 2x applies", abs(z() - 2) < 0.01, str(z()))
    tr = p.evaluate("document.querySelector('.curl-canvas').style.transform")
    check("canvas is transformed", "scale(2)" in tr, tr)
    p.evaluate("window.__reader.next()"); p.wait_for_timeout(900)
    check("turning a page resets zoom", z() == 1 and p.evaluate("window.__reader.page") == 2, f"zoom={z()} page={p.evaluate('window.__reader.page')}")
    p.evaluate("window.__reader.setZoom(99)")
    check("zoom is clamped", z() == 3, str(z()))
    p.evaluate("window.__reader.fitWidth()")
    check("fit resets zoom", z() == 1)

    cdp = ctx.new_cdp_session(p)
    def touches(kind, pts):
        cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y, "id": i} for i, (x, y) in enumerate(pts)]})
    touches("touchStart", [(150, 400), (240, 400)])
    for i in range(1, 9): touches("touchMove", [(150 - 8 * i, 400), (240 + 8 * i, 400)]); p.wait_for_timeout(16)
    touches("touchEnd", [])
    check("two-finger pinch zooms the page", z() > 1.8, str(z()))
    p.evaluate("window.__reader.fitWidth()")

    # ---- camera + MediaPipe under the real CSP ----
    res = p.evaluate("""async () => {
      const host = document.createElement('div'); document.body.appendChild(host);
      const cam = new window.__HandCamera(host);
      const t0 = performance.now(); try { await cam.start(); } catch (e) { return {err: String(e && e.message || e), name: e && e.name}; }
      await new Promise(r => setTimeout(r, 2500)); 
      const v = host.querySelector('video');
      const t1 = performance.now(); const out = {active: cam.active, playing: !!v && !v.paused && v.readyState >= 2, w: v && v.videoWidth};
      cam.stop();
      out.startMs = Math.round(t1 - t0 - 2500); out.after = {active: cam.active, video: !!host.querySelector('video')};
      return out;
    }""")
    print(res)
    check("MediaPipe + camera start without error", "err" not in res, str(res))
    if "err" not in res:
        check("camera video is playing", res["playing"], str(res))
        check("stop() releases camera and removes preview", res["after"] == {"active": False, "video": False}, str(res["after"]))
    check("no 4xx/5xx for bundled model/wasm", not bad, str(bad))
    check("no page errors", not errs, str(errs[:3]))
    b.close()
print("\nFAILED: " + ", ".join(fails) if fails else "\nALL PASSED")
raise SystemExit(1 if fails else 0)
