import { PageCurl, PAPER } from './page-curl';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  PAGE_GAP,
  clampZoom,
  computeOffsets,
  currentPageIndex,
  fitPageScale,
  fitWidthScale,
  outputScale,
  visibleRange,
} from './layout';

const SHEET_FILTER: Record<PageFilter, string> = {
  none: 'none',
  dark: 'invert(1) hue-rotate(180deg)',
  sepia: 'sepia(0.6) contrast(0.92) brightness(0.97)',
};

export type ViewMode = 'continuous' | 'paged';
export type PageFilter = 'none' | 'dark' | 'sepia';
export type TapRegion = 'left' | 'center' | 'right';

export interface TocEntry {
  title: string;
  page: number;
  depth: number;
}

interface PdfOutlineItem {
  title: string;
  dest: unknown;
  items?: PdfOutlineItem[];
}

export interface ReaderStats {
  fps: number;
  worstFrameMs: number;
  heapMB: number | null;
  canvases: number;
  pages: number;
  avgRenderMs: number;
}

interface PageSlot {
  el: HTMLElement;
  canvas: HTMLCanvasElement | null;
  task: RenderTask | null;
  page: PDFPageProxy | null;
  renderedScale: number;
  rendering: boolean;
}

const MAX_CONCURRENT_RENDERS = 2;
const BUFFER_VIEWPORTS = 1; // keep this many viewport-heights rendered above and below

function assetUrl(rel: string): string {
  return new URL(rel, document.baseURI).href;
}

/**
 * Virtualized PDF viewer on top of pdf.js. Only pages near the viewport own a DOM node / canvas;
 * everything else is released so memory stays flat on 1000-page books.
 */
export class PdfReader {
  onMove: (() => void) | null = null;
  /** Page turning: rtl = book bound on the right (Arabic), enabled = animate the curl (otherwise pages jump). */
  readonly flip = { rtl: false, enabled: true };
  private curl: PageCurl | null = null;
  onPageChange: ((page: number) => void) | null = null;
  onTap: ((region: TapRegion) => void) | null = null;
  onZoomChange: ((zoom: number) => void) | null = null;

  private readonly scroller: HTMLElement;
  private readonly content: HTMLElement;
  private mode: ViewMode = 'continuous';
  private zoom = 1;
  private scale = 1;
  private sizes: { w: number; h: number }[];
  private heights: number[] = [];
  private tops: number[] = [];
  private total = 0;
  private maxPageW = 0;
  private readonly slots = new Map<number, PageSlot>();
  private current = 0;
  private generation = 0;
  private activeRenders = 0;
  private raf = 0;
  private resizeTimer = 0;
  private destroyed = false;
  private readonly resizeObserver: ResizeObserver;

  // diagnostics
  private frameTimes: number[] = [];
  private worstFrame = 0;
  private lastFrame = 0;
  private activeUntil = 0;
  private renderMs: number[] = [];

  private constructor(
    private readonly loadingTask: PDFDocumentLoadingTask,
    private readonly pdf: PDFDocumentProxy,
    container: HTMLElement,
    firstSize: { w: number; h: number },
  ) {
    this.sizes = new Array(pdf.numPages).fill(firstSize);
    this.maxPageW = firstSize.w;
    this.scroller = container;
    this.scroller.classList.add('pdf-scroller');
    this.content = document.createElement('div');
    this.content.className = 'pdf-content';
    this.scroller.replaceChildren(this.content);
    this.scroller.addEventListener('scroll', this.onScroll, { passive: true });
    this.resizeObserver = new ResizeObserver(() => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.relayout(), 120);
    });
    this.resizeObserver.observe(this.scroller);
    this.attachGestures();
  }

  static async open(container: HTMLElement, url: string): Promise<PdfReader> {
    pdfjs.GlobalWorkerOptions.workerSrc = assetUrl('./pdfjs/pdf.worker.js');
    const task = pdfjs.getDocument({
      url,
      cMapUrl: assetUrl('./pdfjs/cmaps/'),
      cMapPacked: true,
      standardFontDataUrl: assetUrl('./pdfjs/standard_fonts/'),
      wasmUrl: assetUrl('./pdfjs/wasm/'),
      iccUrl: assetUrl('./pdfjs/iccs/'),
      enableXfa: false,
      disableAutoFetch: true,
      rangeChunkSize: 256 * 1024,
    });
    const pdf = await task.promise;
    const first = await pdf.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    first.cleanup();
    const reader = new PdfReader(task, pdf, container, { w: vp.width, h: vp.height });
    reader.relayout(true);
    return reader;
  }

  // ---------- public API ----------

  /** First page as a small JPEG data URL (library cover). */
  async coverJpeg(width = 280): Promise<string> {
    const page = await this.pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas } as never).promise;
    page.cleanup();
    return canvas.toDataURL('image/jpeg', 0.72);
  }

  get numPages(): number {
    return this.pdf.numPages;
  }
  get page(): number {
    return this.current + 1;
  }
  get viewMode(): ViewMode {
    return this.mode;
  }
  get zoomLevel(): number {
    return this.curl ? this.curl.zoomLevel : this.zoom;
  }

  setFilter(filter: PageFilter): void {
    this.scroller.dataset.filter = filter;
    this.curl?.setFilter(filter);
  }

  setMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    const page = this.current;
    this.mode = mode;
    this.zoom = 1;
    this.scroller.classList.toggle('paged', mode === 'paged');
    if (mode === 'paged') {
      const host = this.scroller.parentElement;
      if (!host) throw new Error('reader container needs a parent');
      this.scroller.style.visibility = 'hidden';
      this.curl = new PageCurl(host, this.pdf.numPages, (i, w, h, f) => this.renderSheet(i, w, h, f), {
        onPage: (i) => this.curlMoved(i),
        onTap: (region) => this.onTap?.(region),
      });
      this.curl.rtl = this.flip.rtl;
      this.curl.animate = this.flip.enabled;
      this.curl.setFilter((this.scroller.dataset.filter as PageFilter | undefined) ?? 'none');
      this.curl.show(page);
    } else {
      this.curl?.destroy();
      this.curl = null;
      this.scroller.style.visibility = '';
      this.relayout(true);
      this.goTo(page + 1);
    }
  }

  /** The reader view changed direction / animation settings. */
  syncFlip(): void {
    if (!this.curl) return;
    this.curl.rtl = this.flip.rtl;
    this.curl.animate = this.flip.enabled;
    this.curl.show(this.curl.index);
  }

  private curlMoved(i: number): void {
    if (i === this.current) return;
    this.current = i;
    this.onPageChange?.(i + 1);
    this.onMove?.();
  }

  /** One full-screen page: fitted into the viewport, centred, on paper (with the colour filter baked in). */
  private async renderSheet(index: number, pxW: number, pxH: number, filter: PageFilter): Promise<HTMLCanvasElement> {
    const page = await this.pdf.getPage(index + 1);
    try {
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(pxW / v1.width, pxH / v1.height);
      const viewport = page.getViewport({ scale });
      const tmp = document.createElement('canvas');
      tmp.width = Math.max(1, Math.floor(viewport.width));
      tmp.height = Math.max(1, Math.floor(viewport.height));
      await page.render({ canvas: tmp, viewport }).promise;
      const sheet = document.createElement('canvas');
      sheet.width = pxW;
      sheet.height = pxH;
      const ctx = sheet.getContext('2d');
      if (!ctx) throw new Error('canvas 2d unavailable');
      ctx.fillStyle = PAPER[filter];
      ctx.fillRect(0, 0, pxW, pxH);
      ctx.filter = SHEET_FILTER[filter];
      ctx.drawImage(tmp, Math.round((pxW - tmp.width) / 2), Math.round((pxH - tmp.height) / 2));
      ctx.filter = 'none';
      tmp.width = tmp.height = 0;
      return sheet;
    } finally {
      page.cleanup();
    }
  }

  goTo(page: number): void {
    const i = Math.min(this.pdf.numPages, Math.max(1, Math.round(page))) - 1;
    if (this.curl) {
      this.curl.show(i);
      this.curlMoved(i);
      return;
    }
    const top = this.mode === 'paged' ? this.tops[i] : this.tops[i] - PAGE_GAP;
    this.scroller.scrollTop = Math.max(0, top);
    this.scheduleUpdate();
  }

  next(): void {
    this.turn(1);
  }
  prev(): void {
    this.turn(-1);
  }

  /** One page forward/back. In paged mode this plays the page-curl animation. */
  private turn(d: 1 | -1): void {
    if (this.curl) {
      if (d === 1) this.curl.next();
      else this.curl.prev();
      return;
    }
    const target = this.page + d;
    if (target >= 1 && target <= this.pdf.numPages) this.goTo(target);
  }

  /** Zoom relative to the fit-width size. focal is in scroller-viewport coordinates. */
  setZoom(zoom: number, focal?: { x: number; y: number }): void {
    if (this.curl) {
      this.curl.setZoom(zoom, focal); // paged mode: focal is in client coordinates
      this.onZoomChange?.(this.curl.zoomLevel);
      return;
    }
    if (this.mode === 'paged') return;
    const next = clampZoom(zoom);
    if (next === this.zoom) return;
    const f = focal ?? { x: this.scroller.clientWidth / 2, y: this.scroller.clientHeight / 2 };
    const cx = this.scroller.scrollLeft + f.x;
    const cy = this.scroller.scrollTop + f.y;
    const ratio = next / this.zoom;
    this.zoom = next;
    this.relayout(false);
    this.scroller.scrollLeft = cx * ratio - f.x;
    this.scroller.scrollTop = cy * ratio - f.y;
    this.onZoomChange?.(this.zoom);
    this.scheduleUpdate();
  }

  fitWidth(): void {
    this.setZoom(1);
  }

  /** Current position in layout-independent terms: page, fraction of that page scrolled, zoom. */
  position(): { page: number; offset: number; zoom: number } {
    if (this.curl) return { page: this.current + 1, offset: 0, zoom: 1 };
    const i = this.current;
    const h = this.heights[i] || 1;
    const top = this.mode === 'paged' ? this.tops[i] : this.tops[i] - PAGE_GAP;
    const offset = Math.min(1, Math.max(0, (this.scroller.scrollTop - top) / h));
    return { page: i + 1, offset, zoom: this.zoom };
  }

  /** Restores a saved position (zoom first, then page, then the fractional offset inside the page). */
  restore(p: { page: number; offset: number; zoom: number }): void {
    if (this.curl) {
      this.goTo(p.page);
      return;
    }
    if (this.mode === 'continuous' && p.zoom && p.zoom !== this.zoom) this.setZoom(p.zoom);
    this.goTo(p.page);
    if (this.mode === 'continuous' && p.offset > 0) {
      const i = Math.min(this.pdf.numPages, Math.max(1, Math.round(p.page))) - 1;
      this.scroller.scrollTop = Math.max(0, this.tops[i] - PAGE_GAP + p.offset * this.heights[i]);
      this.scheduleUpdate();
    }
  }

  /** Table of contents as a flat list with resolved 1-based page numbers (unresolvable entries are dropped). */
  async getToc(): Promise<TocEntry[]> {
    const outline = await this.pdf.getOutline();
    if (!outline) return [];
    const out: TocEntry[] = [];
    const walk = async (items: PdfOutlineItem[], depth: number): Promise<void> => {
      for (const it of items) {
        const page = await this.resolveDestPage(it.dest);
        if (page !== null) out.push({ title: (it.title || '').trim() || '—', page, depth });
        if (it.items?.length) await walk(it.items, depth + 1);
      }
    };
    await walk(outline as PdfOutlineItem[], 0);
    return out;
  }

  private async resolveDestPage(dest: unknown): Promise<number | null> {
    try {
      const explicit = typeof dest === 'string' ? await this.pdf.getDestination(dest) : (dest as unknown[] | null);
      if (!explicit || explicit.length === 0) return null;
      const ref = explicit[0];
      if (typeof ref === 'number') return ref + 1 >= 1 && ref < this.pdf.numPages ? ref + 1 : null;
      const idx = await this.pdf.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      return idx + 1;
    } catch {
      return null;
    }
  }

  stats(): ReaderStats {
    if (this.curl) {
      const c = this.curl.stats();
      const mem0 = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      return { fps: c.fps, worstFrameMs: c.worstFrameMs, heapMB: mem0 ? Math.round(mem0.usedJSHeapSize / 1048576) : null, canvases: c.sheets, pages: this.pdf.numPages, avgRenderMs: c.avgRenderMs };
    }
    const now = performance.now();
    const recent = this.frameTimes.filter((t) => now - t < 1000);
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    return {
      fps: recent.length,
      worstFrameMs: Math.round(this.worstFrame),
      heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
      canvases: Array.from(this.slots.values()).filter((s) => s.canvas).length,
      pages: this.pdf.numPages,
      avgRenderMs: this.renderMs.length ? Math.round(this.renderMs.reduce((a, b) => a + b, 0) / this.renderMs.length) : 0,
    };
  }

  resetStats(): void {
    this.frameTimes = [];
    this.worstFrame = 0;
    this.renderMs = [];
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.curl?.destroy();
    this.curl = null;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.resizeTimer);
    this.resizeObserver.disconnect();
    this.scroller.removeEventListener('scroll', this.onScroll);
    for (const i of Array.from(this.slots.keys())) this.release(i);
    this.scroller.replaceChildren();
    this.scroller.className = '';
    await this.loadingTask.destroy();
  }

  // ---------- layout ----------

  private baseScale(): number {
    const vw = this.scroller.clientWidth;
    const vh = this.scroller.clientHeight;
    const s0 = this.sizes[0];
    return this.mode === 'paged' ? fitPageScale(s0.w, s0.h, vw, vh) : fitWidthScale(s0.w, vw);
  }

  /** Recomputes page geometry. Keeps the reading position unless `resetScroll`. */
  private relayout(keepNothing = false): void {
    if (this.destroyed) return;
    const vw = this.scroller.clientWidth;
    const vh = this.scroller.clientHeight;
    if (vw === 0 || vh === 0) return;
    const anchorPage = this.current;
    const anchorFrac =
      this.heights[anchorPage] > 0 ? (this.scroller.scrollTop - this.tops[anchorPage]) / this.heights[anchorPage] : 0;

    this.scale = this.baseScale() * (this.mode === 'paged' ? 1 : this.zoom);
    if (this.mode === 'paged') {
      this.heights = this.sizes.map(() => vh);
      const o = computeOffsets(this.heights, 0);
      this.tops = o.tops;
      this.total = o.total;
    } else {
      this.heights = this.sizes.map((s) => s.h * this.scale);
      const o = computeOffsets(this.heights, PAGE_GAP);
      this.tops = o.tops;
      this.total = o.total;
    }
    const contentW = Math.max(vw, this.maxPageW * this.scale + PAGE_GAP * 2);
    this.content.style.width = `${contentW}px`;
    this.content.style.height = `${this.total}px`;

    for (const [i, slot] of this.slots) this.placeSlot(i, slot);
    if (!keepNothing && this.heights[anchorPage] !== undefined) {
      this.scroller.scrollTop = this.tops[anchorPage] + anchorFrac * this.heights[anchorPage];
    }
    this.generation++; // invalidate stale renders (scale changed)
    this.scheduleUpdate();
  }

  private placeSlot(i: number, slot: PageSlot): void {
    const s = this.sizes[i];
    const w = s.w * this.scale;
    const h = s.h * this.scale;
    const contentW = parseFloat(this.content.style.width);
    slot.el.style.width = `${w}px`;
    slot.el.style.height = `${h}px`;
    slot.el.style.left = `${(contentW - w) / 2}px`;
    slot.el.style.top = `${this.tops[i] + (this.heights[i] - h) / 2}px`;
    if (slot.canvas) {
      slot.canvas.style.width = `${w}px`;
      slot.canvas.style.height = `${h}px`;
    }
  }

  // ---------- virtualization + rendering ----------

  private readonly onScroll = (): void => {
    this.activeUntil = performance.now() + 600;
    this.scheduleUpdate();
  };

  private scheduleUpdate(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0;
      this.trackFrame(t);
      this.update();
      if (performance.now() < this.activeUntil) this.scheduleUpdate();
    });
  }

  private trackFrame(t: number): void {
    if (this.lastFrame && t - this.lastFrame < 500) this.worstFrame = Math.max(this.worstFrame, t - this.lastFrame);
    this.lastFrame = t;
    const now = performance.now();
    this.frameTimes.push(now);
    while (this.frameTimes.length && now - this.frameTimes[0] > 2000) this.frameTimes.shift();
  }

  private update(): void {
    if (this.destroyed || this.curl || this.tops.length === 0) return;
    const vh = this.scroller.clientHeight;
    const top = this.scroller.scrollTop;
    const buffer = this.mode === 'paged' ? vh : vh * BUFFER_VIEWPORTS;
    const { first, last } = visibleRange(this.tops, this.heights, top, vh, buffer);

    for (const i of Array.from(this.slots.keys())) {
      if (i < first || i > last) this.release(i);
    }
    const cur = currentPageIndex(this.tops, this.heights, top, vh);
    if (cur !== this.current) {
      this.current = cur;
      this.onPageChange?.(cur + 1);
    }
    this.onMove?.();
    const wanted: number[] = [];
    for (let i = first; i <= last; i++) wanted.push(i);
    wanted.sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur));
    for (const i of wanted) {
      let slot = this.slots.get(i);
      if (!slot) {
        const el = document.createElement('div');
        el.className = 'pdf-page';
        this.content.appendChild(el);
        slot = { el, canvas: null, task: null, page: null, renderedScale: 0, rendering: false };
        this.slots.set(i, slot);
        this.placeSlot(i, slot);
      }
    }
    this.pump(wanted);
  }

  private pump(order: number[]): void {
    for (const i of order) {
      if (this.activeRenders >= MAX_CONCURRENT_RENDERS) return;
      const slot = this.slots.get(i);
      if (!slot || slot.rendering) continue;
      if (slot.canvas && Math.abs(slot.renderedScale - this.scale) < 0.001) continue;
      void this.renderSlot(i, slot);
    }
  }

  private async renderSlot(i: number, slot: PageSlot): Promise<void> {
    slot.rendering = true;
    this.activeRenders++;
    const gen = this.generation;
    const started = performance.now();
    try {
      const page = await this.pdf.getPage(i + 1);
      if (this.destroyed || this.slots.get(i) !== slot) {
        page.cleanup();
        return;
      }
      slot.page = page;
      const vp1 = page.getViewport({ scale: 1 });
      const known = this.sizes[i];
      if (Math.abs(known.w - vp1.width) > 0.5 || Math.abs(known.h - vp1.height) > 0.5) {
        this.sizes[i] = { w: vp1.width, h: vp1.height };
        this.maxPageW = Math.max(this.maxPageW, vp1.width);
        this.relayout(false); // this page has a different size than the estimate
        return;
      }
      const scale = this.scale;
      const cssW = vp1.width * scale;
      const cssH = vp1.height * scale;
      const out = outputScale(cssW, cssH, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: scale * out });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      const task = page.render({ canvas, viewport });
      slot.task = task;
      await task.promise;
      slot.task = null;
      if (this.destroyed || this.slots.get(i) !== slot || gen !== this.generation) {
        canvas.width = canvas.height = 0;
        return;
      }
      if (slot.canvas) {
        slot.canvas.width = slot.canvas.height = 0;
        slot.canvas.remove();
      }
      slot.canvas = canvas;
      slot.renderedScale = scale;
      slot.el.appendChild(canvas);
      this.renderMs.push(performance.now() - started);
      if (this.renderMs.length > 50) this.renderMs.shift();
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name !== 'RenderingCancelledException') console.error('render page', i + 1, e);
    } finally {
      slot.rendering = false;
      slot.task = null;
      this.activeRenders--;
      if (!this.destroyed) this.scheduleUpdate();
    }
  }

  private release(i: number): void {
    const slot = this.slots.get(i);
    if (!slot) return;
    slot.task?.cancel();
    if (slot.canvas) {
      slot.canvas.width = slot.canvas.height = 0; // free the bitmap now, not at GC time
      slot.canvas.remove();
    }
    slot.page?.cleanup();
    slot.el.remove();
    this.slots.delete(i);
  }

  // ---------- gestures: pinch zoom, double-tap, tap regions ----------

  private attachGestures(): void {
    const el = this.scroller;
    let pinch: { d0: number; zoom0: number; cx: number; cy: number; fx: number; fy: number; ratio: number } | null = null;
    let lastTap = 0;
    let lastTapPos = { x: 0, y: 0 };
    let tapTimer = 0;
    let down: { x: number; y: number; t: number; moved: boolean } | null = null;

    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    el.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 2 && this.mode === 'continuous') {
          const rect = el.getBoundingClientRect();
          const fx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
          const fy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
          pinch = { d0: dist(e.touches), zoom0: this.zoom, cx: el.scrollLeft + fx, cy: el.scrollTop + fy, fx, fy, ratio: 1 };
          down = null;
        } else if (e.touches.length === 1) {
          down = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), moved: false };
        }
      },
      { passive: true },
    );
    el.addEventListener(
      'touchmove',
      (e) => {
        if (pinch && e.touches.length === 2) {
          e.preventDefault();
          const target = clampZoom(pinch.zoom0 * (dist(e.touches) / pinch.d0));
          pinch.ratio = target / pinch.zoom0;
          this.content.style.transformOrigin = `${pinch.cx}px ${pinch.cy}px`;
          this.content.style.transform = `scale(${pinch.ratio})`; // cheap preview; real re-render on release
        } else if (down && e.touches.length === 1) {
          if (Math.hypot(e.touches[0].clientX - down.x, e.touches[0].clientY - down.y) > 12) down.moved = true;
        }
      },
      { passive: false },
    );
    el.addEventListener('touchend', (e) => {
      if (pinch) {
        if (e.touches.length < 2) {
          const p = pinch;
          pinch = null;
          this.content.style.transform = '';
          this.content.style.transformOrigin = '';
          this.setZoom(p.zoom0 * p.ratio, { x: p.fx, y: p.fy });
        }
        return;
      }
      if (!down || down.moved || performance.now() - down.t > 400) {
        down = null;
        return;
      }
      const rect = el.getBoundingClientRect();
      const x = down.x - rect.left;
      const y = down.y - rect.top;
      down = null;
      const now = performance.now();
      if (now - lastTap < 300 && Math.hypot(x - lastTapPos.x, y - lastTapPos.y) < 40) {
        window.clearTimeout(tapTimer);
        lastTap = 0;
        if (this.mode === 'continuous') this.setZoom(this.zoom > 1.2 ? 1 : 2.5, { x, y });
        return;
      }
      lastTap = now;
      lastTapPos = { x, y };
      const w = rect.width;
      tapTimer = window.setTimeout(() => {
        this.onTap?.(x < w / 3 ? 'left' : x > (w * 2) / 3 ? 'right' : 'center');
      }, 280);
    });
  }
}
