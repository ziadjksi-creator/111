import { updateUrl } from '../app-info';
import type { UpdateService, UpdateState } from '../update/update-service';
import { notesSince } from '../release-notes';
import { showReleaseNotes } from './whats-new';
import { progressPercent } from '../db/progress-repo';
import { filterAndSort, type SortKey, type StatusFilter } from '../library/filter';
import { formatDuration, type HistoryRepo } from '../db/history-repo';
import type { Book, BooksRepo } from '../db/books-repo';
import type { FilesApi } from '../files/plugin';
import type { AddSummary, LibraryService } from '../library/library-service';
import type { CoversRepo } from '../db/covers-repo';
import { icons } from './icons';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function formatSize(bytes: number): string {
  if (bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(mb >= 10 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function summaryText(s: AddSummary): string {
  const parts: string[] = [];
  if (s.added) parts.push(`اتضاف ${s.added}`);
  if (s.existing) parts.push(`موجود قبل كده ${s.existing}`);
  if (s.failed.length) parts.push(`فشل ${s.failed.length} (${s.failed[0].name}: ${s.failed[0].error})`);
  if (s.notPersisted) parts.push(`⚠ ${s.notPersisted} ملف مش هيفضل متاح بعد الريستارت (المصدر مادّيش صلاحية دايمة)`);
  return parts.join(' · ') || 'مفيش جديد';
}

export function progressLine(b: Pick<Book, 'furthestPage' | 'lastPage' | 'totalPages' | 'finishedDate' | 'lastOpenedAt'>): string {
  if (b.lastOpenedAt === null) return 'لسه ما اتفتحش';
  if (b.finishedDate !== null) return 'خلصته ✓';
  return `وقفت عند صفحة ${b.lastPage}${b.totalPages > 0 ? ` من ${b.totalPages}` : ''} · ${progressPercent(b.furthestPage, b.totalPages)}%`;
}

function confirmDialog(message: string, okLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'modal';
    dlg.innerHTML = `<p>${esc(message)}</p><div class="row"><button data-v="0" class="btn ghost">إلغاء</button><button data-v="1" class="btn danger">${esc(okLabel)}</button></div>`;
    dlg.addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset?.v;
      if (v === undefined) return;
      dlg.close();
      dlg.remove();
      resolve(v === '1');
    });
    dlg.addEventListener('cancel', () => {
      dlg.remove();
      resolve(false);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

type Tab = 'library' | 'history' | 'settings';

interface SheetAction {
  id: string;
  label: string;
  icon: string;
  danger?: boolean;
}

/** Bottom sheet with a list of actions; resolves with the chosen id (or null). */
function actionSheet(title: string, actions: SheetAction[]): Promise<string | null> {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'sheet';
    dlg.innerHTML = `<div class="grab"></div><h3>${esc(title)}</h3>${actions
      .map((a) => `<button class="sheet-row ${a.danger ? 'danger' : ''}" data-id="${a.id}">${a.icon}<span>${esc(a.label)}</span></button>`)
      .join('')}`;
    const done = (v: string | null) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const row = t.closest<HTMLElement>('[data-id]');
      if (row) return done(row.dataset.id ?? null);
      if (t === dlg) done(null); // tap on the backdrop
    });
    dlg.addEventListener('cancel', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** Deterministic colour pair + initials for books that have no cover yet. */
function placeholder(title: string): string {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const hue = h % 360;
  const words = title.replace(/\.pdf$/i, '').split(/[\s._-]+/).filter(Boolean);
  const initials = (words[0]?.[0] ?? '') + (words[1]?.[0] ?? '');
  return `<div class="ph" style="--h:${hue}"><span>${esc(initials || '؟')}</span>${icons.book}</div>`;
}

const FILTER_LABELS: [StatusFilter, string][] = [
  ['all', 'الكل'],
  ['reading', 'بقرأه'],
  ['unread', 'ما اتفتحش'],
  ['finished', 'خلصته'],
];
const SORT_LABELS: [SortKey, string][] = [
  ['recent', 'الأحدث قراءة'],
  ['added', 'الأحدث إضافة'],
  ['title', 'الاسم'],
  ['progress', 'التقدم'],
];

export class LibraryView {
  private books: Book[] = [];
  private coverMap = new Map<string, string>();
  private busy = false;
  private query = '';
  private status: StatusFilter = 'all';
  private sort: SortKey = 'recent';
  private tab: Tab = 'library';
  private toastTimer: number | undefined;

  constructor(
    private readonly root: HTMLElement,
    private readonly repo: BooksRepo,
    private readonly service: LibraryService,
    private readonly files: FilesApi,
    private readonly version: string,
    private readonly openBook: (book: Book) => Promise<void>,
    private readonly history: HistoryRepo,
    private readonly updates: UpdateService,
    private readonly covers?: CoversRepo,
  ) {}

  async start(): Promise<void> {
    this.updates.subscribe((st) => {
      this.renderBanner(st);
      if (this.tab === 'settings') this.renderUpdateCard();
    });
    await this.loadBooks();
    this.render();
    // Re-check files in the background (deleted / permission revoked) without blocking the first paint.
    this.service
      .refreshStatuses()
      .then((b) => {
        this.books = b;
        this.renderTab();
      })
      .catch((e) => this.toast(`فحص الملفات فشل: ${e instanceof Error ? e.message : e}`));
  }

  private async loadBooks(): Promise<void> {
    this.books = await this.repo.listBooks();
    this.coverMap = (await this.covers?.all().catch(() => undefined)) ?? new Map();
  }

  private toast(msg: string): void {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el?.classList.remove('show'), 6000);
  }

  private async reload(): Promise<void> {
    await this.loadBooks();
    this.renderTab();
  }

  private async guarded(label: string, fn: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.setBusy(true);
    try {
      await fn();
    } catch (e) {
      this.toast(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.busy = false;
      this.setBusy(false);
      await this.reload();
    }
  }

  private setBusy(on: boolean): void {
    const el = this.root.querySelector('#progress') as HTMLElement | null;
    if (el) {
      el.hidden = !on;
      if (on) el.textContent = 'جاري العمل…';
    }
    this.root.querySelector('#fab')?.toggleAttribute('disabled', on);
  }

  // ---------- shell ----------

  private render(): void {
    this.root.innerHTML = `
      <div class="shell">
        <div id="upd" class="upd" hidden></div>
        <div id="progress" class="working" hidden></div>
        <div id="tab" class="tab"></div>
        <button id="fab" class="fab" aria-label="إضافة كتب">${icons.plus}<span>إضافة</span></button>
        <nav class="tabbar">
          ${(
            [
              ['library', 'المكتبة', icons.library],
              ['history', 'السجل', icons.history],
              ['settings', 'الإعدادات', icons.settings],
            ] as const
          )
            .map(([id, label, ic]) => `<button data-tab="${id}" class="${this.tab === id ? 'on' : ''}">${ic}<span>${label}</span></button>`)
            .join('')}
        </nav>
      </div>`;
    this.root.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab as Tab;
        this.root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
        this.renderTab();
      }),
    );
    this.root.querySelector('#fab')?.addEventListener('click', () => void this.onAdd());
    this.renderTab();
    this.renderBanner(this.updates.current);
  }

  private renderTab(): void {
    const host = this.root.querySelector('#tab') as HTMLElement | null;
    if (!host) return;
    (this.root.querySelector('#fab') as HTMLElement).hidden = this.tab !== 'library';
    if (this.tab === 'library') this.renderLibrary(host);
    else if (this.tab === 'history') void this.renderHistory(host);
    else this.renderSettings(host);
    host.scrollTop = 0;
  }

  // ---------- library tab ----------

  private renderLibrary(host: HTMLElement): void {
    host.innerHTML = `
      <header class="top"><div><h1>صفحة</h1><p class="sub" id="sub"></p></div></header>
      <label class="search">${icons.search}<input id="q" type="search" placeholder="ابحث في مكتبتك" value="${esc(this.query)}" /></label>
      <div id="cont"></div>
      <div class="chips" id="chips"></div>
      <div class="listhead"><span id="count"></span>
        <select id="so" aria-label="الترتيب">${SORT_LABELS.map(([v, l]) => `<option value="${v}" ${this.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <section id="books" class="grid"></section>`;
    const q = host.querySelector('#q') as HTMLInputElement;
    q.addEventListener('input', () => {
      this.query = q.value;
      this.renderList();
    });
    (host.querySelector('#so') as HTMLSelectElement).addEventListener('change', (e) => {
      this.sort = (e.target as HTMLSelectElement).value as SortKey;
      this.renderList();
    });
    this.renderList();
  }

  private renderList(): void {
    const host = this.root.querySelector('#tab') as HTMLElement;
    const list = host.querySelector('#books') as HTMLElement | null;
    if (!list) return;
    const total = this.books.length;
    const reading = this.books.filter((b) => b.lastOpenedAt !== null && b.finishedDate === null).length;
    (host.querySelector('#sub') as HTMLElement).textContent =
      total === 0 ? 'مكتبتك الخاصة' : `${total} كتاب${reading ? ` · ${reading} بتقرأهم` : ''}`;

    const counts = (st: StatusFilter) => filterAndSort(this.books, { query: '', status: st, sort: 'recent' }).length;
    const chips = host.querySelector('#chips') as HTMLElement;
    chips.innerHTML = FILTER_LABELS.map(
      ([v, l]) => `<button data-st="${v}" class="chip ${this.status === v ? 'on' : ''}">${l}<b>${counts(v)}</b></button>`,
    ).join('');
    chips.querySelectorAll<HTMLElement>('[data-st]').forEach((c) =>
      c.addEventListener('click', () => {
        this.status = c.dataset.st as StatusFilter;
        this.renderList();
      }),
    );

    const shown = filterAndSort(this.books, { query: this.query, status: this.status, sort: this.sort });
    (host.querySelector('#count') as HTMLElement).textContent = shown.length === total ? `${total} كتاب` : `${shown.length} من ${total}`;

    // "continue reading" hero: the last book you were reading
    const cont = host.querySelector('#cont') as HTMLElement;
    const last =
      this.query === '' && this.status === 'all'
        ? [...this.books].filter((b) => b.lastOpenedAt !== null && b.finishedDate === null && b.fileStatus === 'ok').sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))[0]
        : undefined;
    cont.innerHTML = last ? this.hero(last) : '';

    list.innerHTML = shown.map((b) => this.card(b)).join('') || this.emptyState();
    const act = (ev: Event) => {
      const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!el) return;
      ev.stopPropagation();
      const id = el.dataset.id as string;
      if (el.dataset.act === 'menu') void this.onMenu(id);
      else if (el.dataset.act === 'open') void this.onOpen(id);
      else if (el.dataset.act === 'add') void this.onAdd();
    };
    list.onclick = act;
    cont.onclick = act;
  }

  private emptyState(): string {
    if (this.books.length > 0) return `<div class="empty"><div class="empty-ic">${icons.search}</div><h3>مفيش كتب مطابقة</h3><p>جرّب كلمة تانية أو غيّر الفلتر.</p></div>`;
    return `<div class="empty"><div class="empty-ic">${icons.book}</div><h3>مكتبتك لسه فاضية</h3><p>ضيف كتبك الـ PDF وهي هتفضل متاحة وتقدّمك محفوظ، وأصل الملفات عمره ما بيتعدّل.</p>
      <button class="btn primary" data-act="add">${icons.plus}<span>إضافة كتب</span></button></div>`;
  }

  private cover(b: Book): string {
    const data = this.coverMap.get(b.id);
    return data ? `<img src="${data}" alt="" loading="lazy" />` : placeholder(b.title);
  }

  private hero(b: Book): string {
    const pct = progressPercent(b.furthestPage, b.totalPages);
    return `<div class="hero" data-act="open" data-id="${esc(b.id)}">
      <div class="hero-cover">${this.cover(b)}</div>
      <div class="hero-body">
        <small>كمّل من حيث وقفت</small>
        <h2>${esc(b.title)}</h2>
        <p>${esc(progressLine(b))}</p>
        <div class="pbar"><div style="width:${pct}%"></div></div>
        <span class="btn primary small">${icons.book}<span>كمّل القراءة</span></span>
      </div>
    </div>`;
  }

  private card(b: Book): string {
    const pct = progressPercent(b.furthestPage, b.totalPages);
    const bad = b.fileStatus !== 'ok';
    const badge = bad
      ? `<span class="badge warn">${b.fileStatus === 'missing' ? 'الملف مش موجود' : 'الصلاحية اتسحبت'}</span>`
      : b.finishedDate !== null
        ? `<span class="badge ok">${icons.check}خلصته</span>`
        : b.lastOpenedAt === null
          ? '<span class="badge new">جديد</span>'
          : '';
    return `<article class="card ${bad ? 'bad' : ''}">
      <div class="cover" data-act="open" data-id="${esc(b.id)}">
        ${this.cover(b)}${badge}
        ${b.lastOpenedAt !== null && b.finishedDate === null ? `<div class="cbar"><div style="width:${pct}%"></div></div>` : ''}
      </div>
      <div class="cmeta">
        <div class="ctitle" data-act="open" data-id="${esc(b.id)}">${esc(b.title)}</div>
        <button class="icon-btn" data-act="menu" data-id="${esc(b.id)}" aria-label="خيارات">${icons.dots}</button>
      </div>
      <div class="csub">${esc(bad ? 'محتاج ربط الملف تاني' : b.lastOpenedAt === null ? [formatSize(b.sizeBytes), b.totalPages > 0 ? `${b.totalPages} صفحة` : ''].filter(Boolean).join(' · ') : b.finishedDate !== null ? 'اتقرا بالكامل' : `${pct}% · صفحة ${b.lastPage}`)}</div>
    </article>`;
  }

  private async onMenu(id: string): Promise<void> {
    const book = this.books.find((b) => b.id === id);
    if (!book) return;
    const actions: SheetAction[] = [{ id: 'open', label: 'افتح الكتاب', icon: icons.book }];
    if (book.fileStatus !== 'ok') actions.push({ id: 'relink', label: 'حدد الملف تاني', icon: icons.link });
    actions.push({ id: 'remove', label: 'احذف من المكتبة', icon: icons.trash, danger: true });
    const pick = await actionSheet(book.title, actions);
    if (pick === 'open') await this.onOpen(id);
    else if (pick === 'relink') await this.onRelink(id);
    else if (pick === 'remove') await this.onRemove(id);
  }

  private async onAdd(): Promise<void> {
    const pick = await actionSheet('إضافة للمكتبة', [
      { id: 'files', label: 'اختار كتب (PDF)', icon: icons.file },
      { id: 'folder', label: 'استورد مجلد كامل', icon: icons.folder },
    ]);
    if (pick === 'files') await this.onAddFiles();
    else if (pick === 'folder') await this.onAddFolder();
  }

  // ---------- history tab ----------

  private async renderHistory(host: HTMLElement): Promise<void> {
    host.innerHTML = '<header class="top"><div><h1>السجل</h1><p class="sub">جلسات قراءتك</p></div></header><div id="hist"></div>';
    const [items, totals] = await Promise.all([this.history.recent(100), this.history.totals()]);
    if (this.tab !== 'history') return;
    const fmt = new Intl.DateTimeFormat(navigator.language || 'ar', { dateStyle: 'medium', timeStyle: 'short' });
    (host.querySelector('#hist') as HTMLElement).innerHTML = `
      <div class="stats">
        <div><b>${totals.sessions}</b><span>جلسة</span></div>
        <div><b>${esc(formatDuration(totals.seconds))}</b><span>وقت القراءة</span></div>
        <div><b>${totals.books}</b><span>كتاب</span></div>
      </div>
      ${
        items.length
          ? `<div class="hlist">${items
              .map(
                (h) => `<div class="hrow"><div class="hdot">${icons.book}</div><div><b>${esc(h.title)}</b>
                  <small>${esc(fmt.format(new Date(h.openedAt)))}</small>
                  <small>صفحة ${h.startPage} ← ${h.endPage} · ${esc(formatDuration(h.activeSeconds))}</small></div></div>`,
              )
              .join('')}</div>`
          : `<div class="empty"><div class="empty-ic">${icons.history}</div><h3>لسه مفيش جلسات</h3><p>أول ما تقرأ هتلاقي هنا كل جلسة ومدتها.</p></div>`
      }`;
  }

  // ---------- settings tab ----------

  private renderSettings(host: HTMLElement): void {
    host.innerHTML = `
      <header class="top"><div><h1>الإعدادات</h1><p class="sub">صفحة · v${esc(this.version)}</p></div></header>
      <section class="panel" id="updcard"></section>
      <section class="panel">
        <h3>${icons.hand}<span>التحكم بحركة اليد</span></h3>
        <p class="hint">دوس على زر اليد في القارئ لتشغيل الكاميرا الأمامية (مفيش صورة بتظهر ولا بتتحفظ).</p>
        <ul class="tips">
          <li><b>تقليب:</b> كف مفتوحة تتحرك بسرعة يمين أو شمال</li>
          <li><b>زوم:</b> سبابة وإبهام ثانية، وبعدين افردهم أو قرّبهم</li>
          <li><b>القوائم:</b> علامة V (سبابة ووسطى) نص ثانية، أو قرصة سريعة بصباعين على الشاشة</li>
        </ul>
      </section>
      <section class="panel">
        <h3>${icons.info}<span>عن التطبيق</span></h3>
        <button class="row-btn" id="wn">ما الجديد في الإصدارات</button>
        <p class="hint">كتبك بتفضل على تليفونك. الحذف من المكتبة بيمسح السجل بس، والملف الأصلي عمره ما بيتعدّل. النت مستخدم للتحديث بس.</p>
      </section>`;
    host.querySelector('#wn')?.addEventListener('click', () => showReleaseNotes(notesSince(null, this.version).slice(0, 4)));
    this.renderUpdateCard();
  }

  private renderUpdateCard(): void {
    const card = this.root.querySelector('#updcard') as HTMLElement | null;
    if (!card) return;
    const st = this.updates.current;
    let line = `أنت على آخر نسخة (v${esc(this.version)})`;
    if (st.phase === 'checking') line = 'بدوّر على نسخة جديدة…';
    else if (st.phase === 'downloading') line = `بنزّل v${esc(st.info?.version ?? '')}…`;
    else if (st.phase === 'ready') line = `v${esc(st.info?.version ?? '')} جاهزة للتثبيت`;
    else if (st.phase === 'installing') line = 'بيتثبت التحديث…';
    else if (st.phase === 'needs_permission') line = 'محتاج تسمح بتثبيت التحديثات';
    else if (st.phase === 'error') line = esc(st.error ?? 'حصل خطأ');
    card.innerHTML = `
      <h3>${icons.download}<span>التحديث</span></h3>
      <p class="hint" id="updline">${line}</p>
      <button class="btn primary" id="update">${icons.refresh}<span>افحص التحديث دلوقتي</span></button>
      <label class="switch"><input type="checkbox" id="auto" /><i></i><span>تحديث تلقائي من GitHub (بيفحص وينزّل ويثبّت لوحده)</span></label>`;
    card.querySelector('#update')?.addEventListener('click', () => void this.onUpdate());
    const auto = card.querySelector('#auto') as HTMLInputElement;
    void this.updates.autoEnabled().then((on) => (auto.checked = on));
    auto.addEventListener('change', () => void this.updates.setAuto(auto.checked));
  }

  /** Manual "update now": check, then (if newer) download and install without leaving the app. */
  private async onUpdate(): Promise<void> {
    this.toast('بدوّر على نسخة جديدة…');
    const newer = await this.updates.checkIfDue(true);
    const st = this.updates.current;
    if (st.phase === 'error') {
      this.toast(st.error ?? 'تعذّر فحص التحديث');
      if (!/مفيش نت/.test(st.error ?? '')) {
        // not a connectivity problem: fall back to the browser download so the user is never stuck
        await this.files.openExternal({ url: updateUrl() }).catch(() => undefined);
      }
      return;
    }
    if (!newer) {
      this.toast(`أنت على آخر نسخة (v${this.version})`);
      return;
    }
    const info = st.info;
    if (info) showReleaseNotes([{ version: info.version, notes: info.notes }]);
    if (st.phase === 'downloading') await this.updates.download();
  }

  private renderBanner(st: UpdateState): void {
    const el = this.root.querySelector('#upd') as HTMLElement | null;
    if (!el) return;
    const v = st.info ? `v${esc(st.info.version)}` : '';
    const mb = (n?: number) => ((n ?? 0) / 1048576).toFixed(1);
    let html = '';
    if (st.phase === 'downloading' && st.info) {
      const pct = st.total ? Math.min(100, Math.round(((st.done ?? 0) / st.total) * 100)) : 0;
      html = `<div class="upd-main">${icons.download}<div><b>بنزّل التحديث ${v}</b><small><bdi>${pct}%</bdi> · <bdi>${mb(st.done)}</bdi> من <bdi>${mb(st.total)} MB</bdi></small></div></div><div class="pbar"><div style="width:${pct}%"></div></div>`;
    } else if (st.phase === 'ready') {
      html = `<div class="upd-main">${icons.download}<div><b>التحديث ${v} جاهز</b><small>هيتثبّت لوحده، أو دوس تثبيت</small></div><button class="btn primary small" id="upd-install">تثبيت</button></div>`;
    } else if (st.phase === 'needs_permission') {
      html = `<div class="upd-main">${icons.info}<div><b>محتاج إذن واحد</b><small>اسمح لـ«صفحة» بتثبيت التحديثات من الإعدادات اللي اتفتحت وارجع</small></div><button class="btn primary small" id="upd-install">تثبيت</button></div>`;
    } else if (st.phase === 'installing') {
      html = `<div class="upd-main">${icons.refresh}<div><b>بيتثبت التحديث…</b><small>التطبيق هيتقفل ويفتح تاني لوحده</small></div></div>`;
    } else if (st.phase === 'error' && st.info) {
      html = `<div class="upd-main err">${icons.info}<div><b>${esc(st.error ?? 'حصل خطأ')}</b></div><button class="btn small" id="upd-retry">تاني</button></div>`;
    }
    el.hidden = html === '';
    el.innerHTML = html;
    el.querySelector('#upd-install')?.addEventListener('click', () => void this.updates.install());
    el.querySelector('#upd-retry')?.addEventListener('click', () => void this.updates.download());
  }

  // ---------- actions ----------

  private setProgress(done: number, total: number): void {
    const el = this.root.querySelector('#progress');
    if (el) el.textContent = `جاري الإضافة… ${done} / ${total}`;
  }

  private onAddFiles(): Promise<void> {
    return this.guarded('إضافة الكتب فشلت', async () => {
      const s = await this.service.pickAndAddFiles((d, t) => this.setProgress(d, t));
      if (s) this.toast(summaryText(s));
    });
  }

  private onAddFolder(): Promise<void> {
    return this.guarded('إضافة المجلد فشلت', async () => {
      const s = await this.service.pickAndImportFolder((d, t) => this.setProgress(d, t));
      if (s) this.toast(summaryText(s));
    });
  }

  private onRelink(id: string): Promise<void> {
    return this.guarded('تحديد الملف فشل', async () => {
      const file = await this.service.pickFileForRelink();
      if (!file) return;
      let r = await this.service.relink(id, file);
      if (r === 'mismatch') {
        const ok = await confirmDialog('الملف ده مختلف عن الكتاب الأصلي. تربطه بنفس الكتاب وتفضل محتفظ بالتقدم؟', 'اربطه');
        if (!ok) return;
        r = await this.service.relink(id, file, true);
      }
      if (r === 'duplicate') this.toast('الملف ده تابع لكتاب تاني في الأرشيف.');
      else if (r === 'ok') this.toast('اتربط الملف وفضل التقدم زي ما هو.');
    });
  }

  private async onRemove(id: string): Promise<void> {
    const book = this.books.find((b) => b.id === id);
    if (!book) return;
    const ok = await confirmDialog(
      `هتتشال "${book.title}" من المكتبة بس (التقدم والملاحظات بتتمسح). الملف الأصلي على التليفون مش هيتمسح أبداً.`,
      'احذف من المكتبة',
    );
    if (!ok) return;
    await this.guarded('الحذف فشل', async () => {
      await this.service.remove(id);
    });
  }

  private onOpen(id: string): Promise<void> {
    const book = this.books.find((b) => b.id === id);
    if (!book) return Promise.resolve();
    if (book.fileStatus !== 'ok') {
      this.toast(book.fileStatus === 'missing' ? 'الملف مش موجود. من القائمة (⋮) اختار "حدد الملف تاني".' : 'الصلاحية على الملف اتسحبت. من القائمة (⋮) اختار "حدد الملف تاني".');
      return Promise.resolve();
    }
    return this.openBook(book);
  }

  /** Called when the reader closes: refresh cards (page counts, covers, progress). */
  async refresh(): Promise<void> {
    await this.reload();
  }
}
