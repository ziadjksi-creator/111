import { Capacitor } from '@capacitor/core';
import type { Book, BooksRepo } from '../db/books-repo';
import type { ProgressRepo, SessionHandle } from '../db/progress-repo';
import type { SettingsRepo } from '../db/settings-repo';
import type { FilesApi } from '../files/plugin';
import type { CoversRepo } from '../db/covers-repo';
import { HandCamera, describeCameraError } from '../gesture/hand-camera';
import type { GestureEvent } from '../gesture/gestures';
import { PdfReader, type PageFilter, type TocEntry, type ViewMode } from './pdf-reader';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const FILTERS: PageFilter[] = ['none', 'dark', 'sepia'];
const FILTER_LABEL: Record<PageFilter, string> = { none: '☀', dark: '🌙', sepia: '📜' };

/** Full-screen reader: toolbars, page slider, jump-back, filters, immersive mode, perf overlay. */
export class ReaderView {
  private reader: PdfReader | null = null;
  private root: HTMLElement | null = null;
  private immersive = false;
  private statsTimer = 0;
  private jumpBackPage: number | null = null;
  private jumpBackTimer = 0;
  private closing = false;
  private book: Book | null = null;
  private toc: TocEntry[] = [];
  private session: SessionHandle | null = null;
  private saveTimer = 0;
  private tickTimer = 0;
  private activeSeconds = 0;
  private dirty = false;
  private cam: HandCamera | null = null;
  private handWanted = false;
  private zoomBase = 0;
  private readonly onVisibility = () => {
    if (document.hidden) {
      void this.saveNow();
      this.cam?.stop(); // the camera is never on while the app is in the background
    } else if (this.handWanted) {
      void this.startHand(true);
    }
  };
  private readonly onPop = () => void this.close(false);

  constructor(
    private readonly host: HTMLElement,
    private readonly files: FilesApi,
    private readonly repo: BooksRepo,
    private readonly settings: SettingsRepo,
    private readonly progress: ProgressRepo,
    private readonly onClosed: () => void,
    private readonly covers?: CoversRepo,
  ) {}

  async open(book: Book): Promise<void> {
    this.book = book;
    const root = document.createElement('div');
    root.className = 'reader';
    root.innerHTML = `
      <div class="bar top">
        <button id="r-close" aria-label="رجوع">→</button>
        <div class="r-title">${esc(book.title)}</div>
        <button id="r-toc" aria-label="الفهرس">☰</button>
        <button id="r-hand" aria-label="التحكم بحركة اليد">🖐</button>
        <button id="r-dir" aria-label="اتجاه تقليب الصفحات">⇄</button>
        <button id="r-mode" aria-label="وضع العرض">⇅</button>
        <button id="r-zout" aria-label="تصغير">−</button>
        <button id="r-zin" aria-label="تكبير">+</button>
        <button id="r-fit" aria-label="عرض الصفحة">⤢</button>
        <button id="r-filter" aria-label="لون الصفحة">☀</button>
        <button id="r-full" aria-label="ملء الشاشة">⛶</button>
        <button id="r-stats" aria-label="إحصائيات">📊</button>
      </div>
      <div class="r-body"><div class="r-scroller" id="r-scroller"></div><div class="r-msg" id="r-msg">جاري التحميل…</div></div>
      <button id="r-back" class="r-back" hidden></button>
      <button id="r-handbox" class="hand-box" aria-label="إيقاف الكاميرا" hidden></button>
      <pre id="r-statsbox" dir="ltr" hidden></pre>
      <div class="bar bottom">
        <input id="r-slider" type="range" min="1" max="1" value="1" />
        <button id="r-page" class="r-page">1 / 1</button>
      </div>`;
    this.host.appendChild(root);
    this.root = root;
    history.pushState({ reader: true }, '');
    window.addEventListener('popstate', this.onPop);
    this.bindStatic(root);

    const msg = root.querySelector('#r-msg') as HTMLElement;
    try {
      const t0 = performance.now();
      const copy = await this.files.copyToCache({ uri: book.uri, key: book.id });
      const url = Capacitor.convertFileSrc(copy.path);
      const scroller = root.querySelector('#r-scroller') as HTMLElement;
      const reader = await PdfReader.open(scroller, url);
      this.reader = reader;
      msg.hidden = true;
      await this.repo.setTotalPages(book.id, reader.numPages);
      const filter = (await this.settings.get('reader.filter', 'none')) as PageFilter;
      const mode = (await this.settings.get('reader.mode', 'paged')) as ViewMode;
      this.applyFilter(FILTERS.includes(filter) ? filter : 'none');
      const hasArabic = /[\u0600-\u06FF]/.test(book.title);
      const savedDir = await this.settings.get(`reader.rtl.${book.id}`, '');
      reader.flip.rtl = savedDir === '' ? hasArabic : savedDir === '1';
      reader.flip.enabled = (await this.settings.get('reader.flip', '1')) === '1';
      if (mode === 'paged') reader.setMode('paged');
      this.syncModeButton();
      this.bindReader(reader, root);
      if (reader.viewMode === 'paged' && (await this.settings.get('reader.fullscreenHint', '0')) === '0') {
        await this.settings.set('reader.fullscreenHint', '1');
        this.toast('الصفحة ملء الشاشة. دوس في النص لإظهار القوائم، واسحب أو دوس على الطرف لتقليب الصفحة');
      }
      if (reader.viewMode === 'paged') await this.setImmersive(true); // the page is the whole screen
      reader.resetStats();
      await this.startReading(book, reader, root);
      if ((await this.settings.get('gesture.used', '0')) === '1') this.warmUpHand(root);
      void this.ensureCover(book, reader);
      console.info(`reader ready in ${Math.round(performance.now() - t0)}ms (${reader.numPages} pages)`);
    } catch (e) {
      const name = (e as { name?: string }).name ?? '';
      const text =
        name === 'PasswordException'
          ? 'الملف محمي بكلمة سر (مش مدعوم لسه).'
          : name === 'InvalidPDFException'
            ? 'الملف ده مش PDF سليم.'
            : `مقدرتش أفتح الملف: ${e instanceof Error ? e.message : String(e)}`;
      msg.textContent = text;
      msg.classList.add('err');
    }
  }

  /** First time a book is opened: keep its first page as the library cover (never blocks reading). */
  private async ensureCover(book: Book, reader: PdfReader): Promise<void> {
    if (!this.covers) return;
    try {
      if (await this.covers.has(book.id)) return;
      await new Promise((r) => window.setTimeout(r, 1200)); // let the first page paint first
      if (this.closing || this.reader !== reader) return;
      await this.covers.save(book.id, await reader.coverJpeg());
    } catch {
      /* a missing cover just falls back to the generated placeholder */
    }
  }

  /** Restores the saved position, opens a session and wires auto-save. */
  private async startReading(book: Book, reader: PdfReader, root: HTMLElement): Promise<void> {
    const saved = await this.progress.load(book.id);
    if (saved) {
      reader.restore(saved);
      this.toast(`كملت من صفحة ${Math.min(saved.page, reader.numPages)}`);
    }
    const now = Date.now();
    this.session = await this.progress.startSession(book.id, reader.page, now);
    await this.progress.save(book.id, reader.position(), reader.numPages, now); // sets start_date / last_opened_at
    reader.onMove = () => this.markDirty();
    document.addEventListener('visibilitychange', this.onVisibility);
    this.tickTimer = window.setInterval(() => {
      if (!document.hidden) this.activeSeconds += 5;
      if (this.dirty) void this.saveNow();
    }, 5000);
    void reader.getToc().then((t) => {
      this.toc = t;
      const btn = root.querySelector('#r-toc') as HTMLButtonElement | null;
      if (btn) btn.hidden = t.length === 0;
    });
  }

  private markDirty(): void {
    this.dirty = true;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.saveNow(), 1500);
  }

  private async saveNow(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    if (!this.reader || !this.book || !this.dirty) return;
    this.dirty = false;
    const pos = this.reader.position();
    const now = Date.now();
    try {
      await this.progress.save(this.book.id, pos, this.reader.numPages, now);
      if (this.session) await this.progress.updateSession(this.session.id, pos.page, this.activeSeconds, now);
    } catch (e) {
      this.dirty = true;
      console.warn('progress save failed', e);
    }
  }

  private toast(text: string): void {
    const el = document.createElement('div');
    el.className = 'r-toast';
    el.textContent = text;
    this.root?.appendChild(el);
    window.setTimeout(() => el.remove(), 2500);
  }

  private showToc(): void {
    if (!this.reader || this.toc.length === 0) return;
    const cur = this.reader.page;
    let active = -1;
    this.toc.forEach((t, i) => {
      if (t.page <= cur) active = i;
    });
    const dlg = document.createElement('dialog');
    dlg.className = 'toc';
    dlg.innerHTML = `<h3>الفهرس</h3><div class="toc-list">${this.toc
      .map(
        (t, i) =>
          `<button data-i="${i}" class="${i === active ? 'on' : ''}" style="padding-inline-start:${8 + t.depth * 16}px"><span>${esc(t.title)}</span><small>${t.page}</small></button>`,
      )
      .join('')}</div><div class="row"><button data-close="1">إغلاق</button></div>`;
    dlg.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!el) return;
      if (el.dataset.close) {
        dlg.close();
        dlg.remove();
      } else if (el.dataset.i !== undefined) {
        const entry = this.toc[Number(el.dataset.i)];
        dlg.close();
        dlg.remove();
        this.jumpTo(entry.page);
      }
    });
    dlg.addEventListener('cancel', () => dlg.remove());
    document.body.appendChild(dlg);
    dlg.showModal();
    (dlg.querySelector('.on') as HTMLElement | null)?.scrollIntoView({ block: 'center' });
  }

  private bindStatic(root: HTMLElement): void {
    const q = <T extends HTMLElement>(id: string) => root.querySelector(`#${id}`) as T;
    q('r-close').addEventListener('click', () => void this.close(true));
    q('r-hand').addEventListener('click', () => void this.toggleHand());
    q('r-handbox').addEventListener('click', () => this.stopHand());
    q('r-toc').hidden = true;
    q('r-toc').addEventListener('click', () => this.showToc());
    q('r-dir').addEventListener('click', async () => {
      if (!this.reader || !this.book) return;
      this.reader.flip.rtl = !this.reader.flip.rtl;
      this.reader.syncFlip();
      await this.settings.set(`reader.rtl.${this.book.id}`, this.reader.flip.rtl ? '1' : '0');
      this.toast(this.reader.flip.rtl ? 'التقليب: من الشمال لليمين (كتاب عربي)' : 'التقليب: من اليمين للشمال (كتاب إنجليزي)');
    });
    q('r-mode').addEventListener('click', async () => {
      if (!this.reader) return;
      const next: ViewMode = this.reader.viewMode === 'continuous' ? 'paged' : 'continuous';
      this.reader.setMode(next);
      this.syncModeButton();
      await this.settings.set('reader.mode', next);
    });
    q('r-zin').addEventListener('click', () => this.reader?.setZoom(this.reader.zoomLevel * 1.25));
    q('r-zout').addEventListener('click', () => this.reader?.setZoom(this.reader.zoomLevel / 1.25));
    q('r-fit').addEventListener('click', () => this.reader?.fitWidth());
    q('r-filter').addEventListener('click', async () => {
      const cur = (q('r-scroller').dataset.filter as PageFilter | undefined) ?? 'none';
      const next = FILTERS[(FILTERS.indexOf(cur) + 1) % FILTERS.length];
      this.applyFilter(next);
      await this.settings.set('reader.filter', next);
    });
    q('r-full').addEventListener('click', () => void this.setImmersive(!this.immersive));
    q('r-stats').addEventListener('click', () => this.toggleStats());
    q('r-back').addEventListener('click', () => {
      if (this.jumpBackPage !== null) this.reader?.goTo(this.jumpBackPage);
      this.hideJumpBack();
    });
  }

  private bindReader(reader: PdfReader, root: HTMLElement): void {
    const q = <T extends HTMLElement>(id: string) => root.querySelector(`#${id}`) as T;
    const slider = q<HTMLInputElement>('r-slider');
    const label = q('r-page');
    const n = reader.numPages;
    slider.max = String(n);
    const show = (p: number) => {
      label.textContent = `${p} / ${n}`;
    };
    show(reader.page);
    reader.onPageChange = (p) => {
      slider.value = String(p);
      show(p);
    };
    slider.addEventListener('input', () => show(Number(slider.value)));
    slider.addEventListener('change', () => this.jumpTo(Number(slider.value)));
    label.addEventListener('click', () => void this.askPage());
    reader.onTap = (region) => {
      // tapping the far side of the spine turns forward: LTR book -> right edge, RTL book -> left edge
      if (reader.viewMode === 'paged' && region !== 'center') {
        if ((region === 'right') !== reader.flip.rtl) reader.next();
        else reader.prev();
      }
      else void this.setImmersive(!this.immersive);
    };
  }

  // ---------- hand control (camera, on-device) ----------

  /** Used the feature before: load the model quietly (camera stays OFF) so the next start is quick. */
  private warmUpHand(root: HTMLElement): void {
    window.setTimeout(() => {
      if (this.closing || !this.root) return;
      const box = root.querySelector('#r-handbox') as HTMLElement | null;
      if (!box) return;
      this.ensureCam(box);
      void this.cam?.prepare().catch(() => undefined);
    }, 1500);
  }

  private ensureCam(box: HTMLElement): void {
    if (this.cam) return;
    this.cam = new HandCamera(box);
    this.cam.onGesture = (e) => this.onGesture(e);
    this.cam.onPresence = (p) => box.classList.toggle('seen', p);
  }

  private async toggleHand(): Promise<void> {
    if (this.handWanted) return this.stopHand();
    this.handWanted = true;
    await this.startHand(false);
  }

  private async startHand(silent: boolean): Promise<void> {
    const box = this.root?.querySelector('#r-handbox') as HTMLElement | null;
    const btn = this.root?.querySelector('#r-hand') as HTMLElement | null;
    if (!box || !btn) return;
    this.ensureCam(box);
    if (!this.cam) return;
    try {
      if (!silent) this.toast('بشغّل الكاميرا… (مفيش صورة بتظهر ولا بتتحفظ ولا بتتبعت)');
      await this.cam.start();
      if (!this.handWanted) return this.cam.stop();
      box.hidden = false;
      btn.classList.add('on');
      void this.settings.set('gesture.used', '1');
      if (!silent)
        this.toast('كف مفتوحة بسرعة = تقليب. سبابة+إبهام ثانية ثم افردهم = زوم. سبابة+وسطى (علامة V) نص ثانية = إظهار/إخفاء الأدوات');
    } catch (e) {
      this.handWanted = false;
      this.cam?.stop();
      box.hidden = true;
      btn.classList.remove('on');
      this.toast(describeCameraError(e));
    }
  }

  private stopHand(): void {
    this.handWanted = false;
    this.cam?.stop();
    const box = this.root?.querySelector('#r-handbox') as HTMLElement | null;
    if (box) box.hidden = true;
    this.root?.querySelector('#r-hand')?.classList.remove('on');
  }

  private onGesture(e: GestureEvent): void {
    const reader = this.reader;
    if (!reader) return;
    if (e.type === 'swipe') {
      // hand moving to the user's left turns forward in an LTR book; the other way in an RTL book
      if ((e.dir === 'left') !== reader.flip.rtl) reader.next();
      else reader.prev();
    } else if (e.type === 'menu') {
      void this.setImmersive(!this.immersive);
    } else if (e.type === 'zoom') {
      if (this.zoomBase === 0) this.zoomBase = reader.zoomLevel;
      const cx = e.focal.x * window.innerWidth;
      const cy = e.focal.y * window.innerHeight;
      const scroller = this.root?.querySelector('#r-scroller') as HTMLElement | null;
      if (reader.viewMode === 'paged' || !scroller) reader.setZoom(this.zoomBase * e.factor, { x: cx, y: cy });
      else {
        const r = scroller.getBoundingClientRect();
        reader.setZoom(this.zoomBase * e.factor, { x: cx - r.left, y: cy - r.top });
      }
    } else {
      this.zoomBase = 0;
    }
  }

  /** Jumps and remembers where we came from so one tap returns. */
  private jumpTo(page: number): void {
    if (!this.reader) return;
    const from = this.reader.page;
    if (Math.abs(page - from) > 1) this.showJumpBack(from);
    this.reader.goTo(page);
  }

  private showJumpBack(page: number): void {
    const btn = this.root?.querySelector('#r-back') as HTMLButtonElement | null;
    if (!btn) return;
    this.jumpBackPage = page;
    btn.textContent = `↩ رجوع للصفحة ${page}`;
    btn.hidden = false;
    window.clearTimeout(this.jumpBackTimer);
    this.jumpBackTimer = window.setTimeout(() => this.hideJumpBack(), 10000);
  }

  private hideJumpBack(): void {
    const btn = this.root?.querySelector('#r-back') as HTMLButtonElement | null;
    if (btn) btn.hidden = true;
    this.jumpBackPage = null;
  }

  private askPage(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.reader) return resolve();
      const dlg = document.createElement('dialog');
      dlg.innerHTML = `<p>اذهب إلى صفحة (1 – ${this.reader.numPages})</p>
        <input id="gp" type="number" inputmode="numeric" min="1" max="${this.reader.numPages}" value="${this.reader.page}" />
        <div class="row"><button data-v="0">إلغاء</button><button data-v="1">اذهب</button></div>`;
      const done = (go: boolean) => {
        const v = Number((dlg.querySelector('#gp') as HTMLInputElement).value);
        dlg.close();
        dlg.remove();
        if (go && Number.isFinite(v)) this.jumpTo(v);
        resolve();
      };
      dlg.addEventListener('click', (e) => {
        const v = (e.target as HTMLElement).dataset?.v;
        if (v !== undefined) done(v === '1');
      });
      dlg.addEventListener('cancel', () => done(false));
      document.body.appendChild(dlg);
      dlg.showModal();
      (dlg.querySelector('#gp') as HTMLInputElement).select();
    });
  }

  private applyFilter(f: PageFilter): void {
    this.reader?.setFilter(f);
    const scroller = this.root?.querySelector('#r-scroller') as HTMLElement | null;
    if (scroller) scroller.dataset.filter = f;
    const btn = this.root?.querySelector('#r-filter');
    if (btn) btn.textContent = FILTER_LABEL[f];
  }

  private syncModeButton(): void {
    const btn = this.root?.querySelector('#r-mode');
    if (btn && this.reader) btn.textContent = this.reader.viewMode === 'continuous' ? '⇅' : '▭';
    const dir = this.root?.querySelector('#r-dir') as HTMLElement | null;
    if (dir && this.reader) dir.hidden = this.reader.viewMode !== 'paged';
    this.root?.classList.toggle('paged-mode', this.reader?.viewMode === 'paged');
  }

  private async setImmersive(on: boolean): Promise<void> {
    this.immersive = on;
    this.root?.classList.toggle('immersive', on);
    try {
      await this.files.setImmersive({ enabled: on });
    } catch {
      // the in-app bars are hidden anyway; system bars are best-effort
    }
  }

  private toggleStats(): void {
    const box = this.root?.querySelector('#r-statsbox') as HTMLElement | null;
    if (!box) return;
    box.hidden = !box.hidden;
    window.clearInterval(this.statsTimer);
    if (box.hidden) return;
    const tick = () => {
      if (!this.reader) return;
      const s = this.reader.stats();
      box.textContent =
        `fps ${s.fps}  worst-frame ${s.worstFrameMs}ms\n` +
        `heap ${s.heapMB ?? 'n/a'} MB  canvases ${s.canvases}\n` +
        `avg render ${s.avgRenderMs}ms  pages ${s.pages}`;
    };
    tick();
    this.statsTimer = window.setInterval(tick, 500);
  }

  async close(fromButton: boolean): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    window.removeEventListener('popstate', this.onPop);
    window.clearInterval(this.statsTimer);
    window.clearTimeout(this.jumpBackTimer);
    window.clearInterval(this.tickTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.handWanted = false;
    this.cam?.dispose();
    this.cam = null;
    if (this.reader && this.book) {
      this.dirty = true;
      await this.saveNow();
      if (this.session) await this.progress.updateSession(this.session.id, this.reader.page, this.activeSeconds, Date.now(), true).catch(() => undefined);
    }
    if (this.immersive) await this.setImmersive(false);
    if (fromButton && history.state?.reader) history.back(); // pops our entry; our popstate listener is already removed
    await this.reader?.destroy();
    this.reader = null;
    this.root?.remove();
    this.root = null;
    this.onClosed();
  }
}
