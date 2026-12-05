import { applyTransform, curlAt, flatSideQuad, progressFromDrag, reflection, shouldComplete, type Curl, type Pt } from './curl-geometry';

export type CurlFilter = 'none' | 'dark' | 'sepia';
export type CurlTap = 'left' | 'center' | 'right';

/** Renders one page, fitted and centred, onto a canvas of exactly the given pixel size (paper colour included). */
export type SheetRenderer = (index: number, pxW: number, pxH: number, filter: CurlFilter) => Promise<HTMLCanvasElement>;

export interface CurlHooks {
  onPage: (index: number) => void;
  onTap: (region: CurlTap) => void;
}

export const PAPER: Record<CurlFilter, string> = { none: '#ffffff', dark: '#111111', sepia: '#f3e7cf' };
const MAX_PIXELS = 3_500_000;
const KEEP = 1; // sheets kept on each side of the current page
const TURN_MS = 380;
const MAX_ZOOM = 3;

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

interface Drag {
  dir: 1 | -1;
  /** 0 = nothing happened yet, 1 = the turn is complete (in both directions). */
  a: number;
  lift: number;
}

/** Full-screen single page with a drag-driven corner page curl. */
export class PageCurl {
  rtl = false;
  animate = true;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ro: ResizeObserver;
  private readonly sheets = new Map<number, HTMLCanvasElement>();
  private readonly pending = new Map<number, Promise<void>>();
  private queue: Promise<void> = Promise.resolve();
  private gen = 0;
  private filter: CurlFilter = 'none';
  private cur = 0;
  private drag: Drag | null = null;
  private anim: { cancel: () => void; finish: () => void } | null = null;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private raf = 0;
  private destroyed = false;
  private frameTimes: number[] = [];
  private worst = 0;
  private lastFrame = 0;
  private renderMs: number[] = [];
  private zoom = 1;
  private tx = 0;
  private ty = 0;

  constructor(
    private readonly host: HTMLElement,
    private readonly numPages: number,
    private readonly render: SheetRenderer,
    private readonly hooks: CurlHooks,
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'curl-canvas';
    this.host.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('canvas 2d unavailable');
    this.ctx = ctx;
    this.measure();
    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(this.host);
    this.attachTouch();
  }

  get index(): number {
    return this.cur;
  }
  get busy(): boolean {
    return this.drag !== null;
  }

  stats(): { fps: number; worstFrameMs: number; sheets: number; avgRenderMs: number } {
    const now = performance.now();
    return {
      fps: this.frameTimes.filter((t) => now - t < 1000).length,
      worstFrameMs: Math.round(this.worst),
      sheets: this.sheets.size,
      avgRenderMs: this.renderMs.length ? Math.round(this.renderMs.reduce((a, b) => a + b, 0) / this.renderMs.length) : 0,
    };
  }

  setFilter(f: CurlFilter): void {
    if (f === this.filter) return;
    this.filter = f;
    this.invalidate();
  }

  get zoomLevel(): number {
    return this.zoom;
  }

  /**
   * Zoom the page about a point (client coordinates). The sheet is not re-rendered: it is drawn at device resolution,
   * so a moderate zoom stays sharp enough and stays instant. Turning a page resets it.
   */
  setZoom(z: number, focal?: { x: number; y: number }): void {
    const next = Math.min(MAX_ZOOM, Math.max(1, z));
    if (next === this.zoom) return;
    const rect = this.canvas.getBoundingClientRect();
    const fx = focal ? focal.x - rect.left : this.W / 2;
    const fy = focal ? focal.y - rect.top : this.H / 2;
    // rect already includes the current transform, so convert the focal point back to unscaled canvas space
    const ux = (fx - this.tx) / this.zoom;
    const uy = (fy - this.ty) / this.zoom;
    this.zoom = next;
    this.tx = fx - ux * next;
    this.ty = fy - uy * next;
    this.applyView();
  }

  private panBy(dx: number, dy: number): void {
    this.tx += dx;
    this.ty += dy;
    this.applyView();
  }

  private applyView(): void {
    if (this.zoom <= 1.001) {
      this.zoom = 1;
      this.tx = this.ty = 0;
    } else {
      this.tx = Math.min(0, Math.max(this.W * (1 - this.zoom), this.tx));
      this.ty = Math.min(0, Math.max(this.H * (1 - this.zoom), this.ty));
    }
    this.canvas.style.transformOrigin = '0 0';
    this.canvas.style.transform = this.zoom === 1 ? '' : `translate(${this.tx}px, ${this.ty}px) scale(${this.zoom})`;
  }

  /** Instant jump (no animation). */
  show(index: number): void {
    this.setZoom(1);
    this.settle();
    this.cur = Math.min(this.numPages - 1, Math.max(0, index));
    this.prefetch();
    this.requestDraw();
  }

  next(): void {
    this.turn(1);
  }
  prev(): void {
    this.turn(-1);
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.anim?.cancel();
    this.ro.disconnect();
    this.canvas.remove();
    this.canvas.width = this.canvas.height = 0;
    for (const c of this.sheets.values()) c.width = c.height = 0;
    this.sheets.clear();
  }

  // ---------- turning ----------

  private settle(): void {
    if (this.anim) this.anim.finish();
    this.drag = null;
  }

  private turn(dir: 1 | -1): void {
    this.setZoom(1);
    this.settle();
    const to = this.cur + dir;
    if (to < 0 || to >= this.numPages) return;
    if (!this.animate) {
      this.cur = to;
      this.commitPage();
      return;
    }
    this.drag = { dir, a: 0, lift: this.H * 0.1 };
    this.prefetch();
    void this.sheetReady(dir === 1 ? to : this.cur).then(() => this.run(0, 1));
  }

  private run(from: number, to: number, ms = TURN_MS): void {
    const d = this.drag;
    if (!d) return;
    const t0 = performance.now();
    const dur = Math.max(80, ms * Math.abs(to - from));
    let id = 0;
    let done = false;
    const end = (commit: boolean) => {
      if (done) return;
      done = true;
      cancelAnimationFrame(id);
      this.anim = null;
      d.a = to;
      if (commit && to === 1) {
        this.cur += d.dir;
        this.drag = null;
        this.commitPage();
      } else {
        this.drag = null;
        this.requestDraw();
      }
    };
    const step = (now: number) => {
      if (this.destroyed || done) return;
      const k = Math.min(1, (now - t0) / dur);
      d.a = from + (to - from) * ease(k);
      this.paint();
      if (k >= 1) end(true);
      else id = requestAnimationFrame(step);
    };
    this.anim = { cancel: () => end(false), finish: () => end(true) };
    id = requestAnimationFrame(step);
  }

  private commitPage(): void {
    this.hooks.onPage(this.cur);
    this.prefetch();
    this.requestDraw();
  }

  // ---------- sheets ----------

  private measure(): void {
    this.W = Math.max(1, this.host.clientWidth);
    this.H = Math.max(1, this.host.clientHeight);
    const wanted = window.devicePixelRatio || 1;
    this.dpr = Math.max(1, Math.min(wanted, Math.sqrt(MAX_PIXELS / (this.W * this.H))));
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
  }

  private onResize(): void {
    if (this.destroyed) return;
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    if (w === this.W && h === this.H) return;
    this.settle();
    this.measure();
    this.invalidate();
  }

  private invalidate(): void {
    this.gen++;
    for (const c of this.sheets.values()) c.width = c.height = 0;
    this.sheets.clear();
    this.pending.clear();
    this.prefetch();
    this.requestDraw();
  }

  private prefetch(): void {
    const want = [this.cur, this.cur + 1, this.cur - 1].filter((i) => i >= 0 && i < this.numPages);
    for (const i of want) void this.ensure(i);
    for (const [i, c] of Array.from(this.sheets)) {
      if (Math.abs(i - this.cur) > KEEP) {
        c.width = c.height = 0;
        this.sheets.delete(i);
      }
    }
  }

  private ensure(i: number): Promise<void> {
    if (this.sheets.has(i)) return Promise.resolve();
    const existing = this.pending.get(i);
    if (existing) return existing;
    const gen = this.gen;
    const p = (this.queue = this.queue.then(async () => {
      if (this.destroyed || gen !== this.gen || Math.abs(i - this.cur) > KEEP + 1) return;
      const t0 = performance.now();
      try {
        const sheet = await this.render(i, this.canvas.width, this.canvas.height, this.filter);
        if (this.destroyed || gen !== this.gen) {
          sheet.width = sheet.height = 0;
          return;
        }
        this.sheets.set(i, sheet);
        this.renderMs.push(performance.now() - t0);
        if (this.renderMs.length > 30) this.renderMs.shift();
      } catch (e) {
        console.warn('sheet render failed', i, e);
      }
    }).finally(() => {
      this.pending.delete(i);
      this.requestDraw();
    }));
    this.pending.set(i, p);
    return p;
  }

  private sheetReady(i: number): Promise<void> {
    return this.ensure(i);
  }

  // ---------- drawing ----------

  private requestDraw(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.paint();
    });
  }

  private paint(): void {
    if (this.destroyed) return;
    const t = performance.now();
    if (this.lastFrame) this.worst = Math.max(this.worst * 0.98, t - this.lastFrame);
    this.lastFrame = t;
    this.frameTimes.push(t);
    while (this.frameTimes.length && t - this.frameTimes[0] > 2000) this.frameTimes.shift();

    const { ctx, W, H } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PAPER[this.filter];
    ctx.fillRect(0, 0, W, H);
    const d = this.drag;
    if (!d) {
      this.drawFlat(this.sheets.get(this.cur));
      return;
    }
    const top = this.sheets.get(d.dir === 1 ? this.cur : this.cur - 1);
    const under = this.sheets.get(d.dir === 1 ? this.cur + 1 : this.cur);
    const progress = d.dir === 1 ? d.a : 1 - d.a;
    this.drawCurl(top, under, curlAt(W, H, progress, d.lift));
  }

  private drawFlat(sheet?: HTMLCanvasElement): void {
    if (sheet) this.image(sheet, null);
  }

  /** Draws a sheet in "page space" (spine on the left). For RTL books the whole space is mirrored. */
  private image(sheet: HTMLCanvasElement, m: ReadonlyArray<number> | null): void {
    const { ctx, W, H } = this;
    ctx.save();
    if (this.rtl) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    if (m) ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    if (this.rtl) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(sheet, 0, 0, W, H);
    ctx.restore();
  }

  private space(fn: () => void): void {
    const { ctx, W } = this;
    ctx.save();
    if (this.rtl) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    fn();
    ctx.restore();
  }

  private poly(pts: Pt[]): void {
    const { ctx } = this;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  }

  private drawCurl(top: HTMLCanvasElement | undefined, under: HTMLCanvasElement | undefined, c: Curl): void {
    const { ctx, W, H } = this;
    if (under) this.image(under, null);
    if (c.len < 0.5) {
      if (top) this.image(top, null);
      return;
    }
    const reach = Math.hypot(W, H) * 2;
    const grad = (x0: Pt, dir: Pt, len: number, stops: [number, string][]) => {
      const g = ctx.createLinearGradient(x0.x, x0.y, x0.x + dir.x * len, x0.y + dir.y * len);
      for (const [o, col] of stops) g.addColorStop(o, col);
      return g;
    };
    const big = (): void => ctx.fillRect(-reach, -reach, reach * 3, reach * 3);
    const away = { x: -c.n.x, y: -c.n.y };

    // 1. the flat part that stays on the page, with the flap's shadow falling on it
    this.space(() => {
      ctx.save();
      this.poly(flatSideQuad(c));
      ctx.clip();
      if (top) {
        ctx.save();
        // cancel the space mirroring for the image itself
        if (this.rtl) {
          ctx.translate(W, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(top, 0, 0, W, H);
        ctx.restore();
      }
      ctx.fillStyle = grad(c.m, c.n, 46, [[0, 'rgba(0,0,0,0.32)'], [1, 'rgba(0,0,0,0)']]);
      big();
      ctx.restore();

      // 2. soft shade on the revealed page right next to the fold
      ctx.save();
      this.poly(flatSideQuad({ ...c, n: away }));
      ctx.clip();
      ctx.fillStyle = grad(c.m, away, 30, [[0, 'rgba(0,0,0,0.20)'], [1, 'rgba(0,0,0,0)']]);
      big();
      ctx.restore();

      // 3. the flap: back of the lifted corner, lying on the flat part
      const r = reflection(c);
      const flap = [applyTransform(r, 0, 0), applyTransform(r, W, 0), applyTransform(r, W, H), applyTransform(r, 0, H)];
      ctx.save();
      this.poly(flatSideQuad(c));
      ctx.clip();
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 26;
      ctx.fillStyle = PAPER[this.filter];
      this.poly(flap);
      ctx.fill();
      ctx.restore();
      this.poly(flap);
      ctx.clip();
      if (top) {
        ctx.save();
        ctx.globalAlpha = 0.2;
        ctx.transform(r[0], r[1], r[2], r[3], r[4], r[5]);
        if (this.rtl) {
          ctx.translate(W, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(top, 0, 0, W, H);
        ctx.restore();
      }
      ctx.fillStyle = grad(c.m, c.n, 120, [[0, 'rgba(0,0,0,0.30)'], [0.25, 'rgba(0,0,0,0.05)'], [1, 'rgba(255,255,255,0.10)']]);
      big();
      ctx.restore();
      ctx.restore();
    });
  }

  // ---------- touch ----------

  private attachTouch(): void {
    const el = this.canvas;
    let start: { x: number; y: number; t: number } | null = null;
    let samples: { x: number; t: number }[] = [];
    let pinch: { d0: number; z0: number; t: number; moved: boolean } | null = null;
    let pan: { x: number; y: number } | null = null;
    const span = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;

    const toward = (dx: number) => (this.rtl ? -dx : dx); // + = moving right in page space
    el.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 2) {
          start = null;
          this.settle();
          pinch = { d0: span(e.touches), z0: this.zoom, t: performance.now(), moved: false };
          return;
        }
        if (e.touches.length !== 1) {
          start = null;
          return;
        }
        this.settle();
        start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now() };
        samples = [{ x: start.x, t: start.t }];
        pan = this.zoom > 1 ? { x: start.x, y: start.y } : null;
      },
      { passive: true },
    );
    el.addEventListener(
      'touchmove',
      (e) => {
        if (pinch && e.touches.length === 2) {
          e.preventDefault();
          const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
          const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
          if (Math.abs(span(e.touches) - pinch.d0) > 24) pinch.moved = true;
          this.setZoom(pinch.z0 * (span(e.touches) / pinch.d0), { x: cx, y: cy });
          return;
        }
        if (!start || e.touches.length !== 1) return;
        e.preventDefault();
        const x = e.touches[0].clientX;
        const y = e.touches[0].clientY;
        if (pan) {
          this.panBy(x - pan.x, y - pan.y); // zoomed in: a drag moves the page instead of turning it
          pan = { x, y };
          return;
        }
        const dx = toward(x - start.x);
        const dy = y - start.y;
        samples.push({ x, t: performance.now() });
        if (samples.length > 8) samples.shift();
        if (!this.drag) {
          if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 0.5) return;
          const dir: 1 | -1 = dx < 0 ? 1 : -1;
          const to = this.cur + dir;
          if (to < 0 || to >= this.numPages) return;
          this.drag = { dir, a: 0, lift: 0 };
          this.prefetch();
        }
        const d = this.drag;
        d.a = progressFromDrag(d.dir === 1 ? -dx : dx, this.W);
        d.lift = Math.min(this.H * 0.4, Math.max(0, -dy)) * 0.7;
        this.paint();
      },
      { passive: false },
    );
    const end = (e: TouchEvent) => {
      if (e.touches.length === 0 && pinch) {
        // a quick two-finger tap (no spreading) = show/hide the toolbars; a tap on the page would turn it instead
        if (!pinch.moved && performance.now() - pinch.t < 350) this.hooks.onTap('center');
        pinch = null;
      }
      pan = null;
      const s = start;
      start = null;
      if (!s) return;
      const d = this.drag;
      if (!d) {
        const dt = performance.now() - s.t;
        const x = e.changedTouches[0]?.clientX ?? s.x;
        const y = e.changedTouches[0]?.clientY ?? s.y;
        if (dt < 500 && Math.hypot(x - s.x, y - s.y) < 14) {
          const rect = el.getBoundingClientRect();
          const rx = (s.x - rect.left) / rect.width;
          this.hooks.onTap(rx < 0.27 ? 'left' : rx > 0.73 ? 'right' : 'center');
        }
        return;
      }
      const last = samples[samples.length - 1];
      const first = samples.find((p) => last.t - p.t < 120) ?? samples[0];
      const vx = last.t > first.t ? toward(last.x - first.x) / (last.t - first.t) : 0;
      // velocity along the "completing" direction: forward completes by moving left, backward by moving right
      const along = d.dir === 1 ? -vx : vx;
      if (shouldComplete(d.a, along)) this.run(d.a, 1, 300);
      else this.run(d.a, 0, 260);
    };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', () => {
      start = null;
      pinch = null;
      pan = null;
      if (this.drag) this.run(this.drag.a, 0, 200);
    });
  }
}
