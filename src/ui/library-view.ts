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

function progressBar(b: Book): string {
  const pct = progressPercent(b.furthestPage, b.totalPages);
  return `<div class="pbar"><div style="width:${pct}%"></div></div><div class="meta">${esc(progressLine(b))}</div>`;
}

function confirmDialog(message: string, okLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.innerHTML = `<p>${esc(message)}</p><div class="row"><button data-v="0">إلغاء</button><button data-v="1" class="danger">${esc(okLabel)}</button></div>`;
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

export class LibraryView {
  private books: Book[] = [];
  private busy = false;
  private query = '';
  private status: StatusFilter = 'all';
  private sort: SortKey = 'recent';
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
  ) {}

  async start(): Promise<void> {
    this.updates.subscribe((st) => this.renderBanner(st));
    this.books = await this.repo.listBooks();
    this.render();
    // Re-check files in the background (deleted / permission revoked) without blocking the first paint.
    this.service
      .refreshStatuses()
      .then((b) => {
        this.books = b;
        this.render();
      })
      .catch((e) => this.toast(`فحص الملفات فشل: ${e instanceof Error ? e.message : e}`));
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
    this.books = await this.repo.listBooks();
    this.render();
  }

  private async guarded(label: string, fn: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await fn();
    } catch (e) {
      this.toast(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.busy = false;
      await this.reload();
    }
  }

  private render(): void {
    this.root.innerHTML = `
      <header><h1>صفحة</h1><small id="ver" style="cursor:pointer">v${esc(this.version)}</small><button class="link" id="update">تحديث التطبيق</button></header>
      <div id="upd" class="upd" hidden></div>
      <label class="auto"><input type="checkbox" id="auto" /> تحديث تلقائي (بيفحص نسخة جديدة من GitHub كل كام ساعة)</label>
      <div class="actions">
        <button id="add-files" ${this.busy ? 'disabled' : ''}>＋ إضافة كتب</button>
        <button id="add-folder" ${this.busy ? 'disabled' : ''}>📁 إضافة مجلد</button>
      </div>
      <div class="filters">
        <input id="q" type="search" placeholder="🔎 ابحث في الأرشيف" value="${esc(this.query)}" />
        <select id="st" aria-label="الحالة">
          ${([['all', 'الكل'], ['reading', 'بقرأه'], ['unread', 'ما اتفتحش'], ['finished', 'خلصته']] as const).map(([v, l]) => `<option value="${v}" ${this.status === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <select id="so" aria-label="الترتيب">
          ${([['recent', 'الأحدث قراءة'], ['added', 'الأحدث إضافة'], ['title', 'الاسم'], ['progress', 'التقدم']] as const).map(([v, l]) => `<option value="${v}" ${this.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <button id="hist" class="link">🕘 السجل</button>
      </div>
      <p id="progress" ${this.busy ? '' : 'hidden'}>جاري العمل…</p>
      <section id="books"></section>`;
    this.renderList();
    const q = this.root.querySelector('#q') as HTMLInputElement;
    q.addEventListener('input', () => {
      this.query = q.value;
      this.renderList();
    });
    (this.root.querySelector('#st') as HTMLSelectElement).addEventListener('change', (e) => {
      this.status = (e.target as HTMLSelectElement).value as StatusFilter;
      this.renderList();
    });
    (this.root.querySelector('#so') as HTMLSelectElement).addEventListener('change', (e) => {
      this.sort = (e.target as HTMLSelectElement).value as SortKey;
      this.renderList();
    });
    this.root.querySelector('#hist')?.addEventListener('click', () => void this.showHistory());
    this.root.querySelector('#add-files')?.addEventListener('click', () => this.onAddFiles());
    this.root.querySelector('#add-folder')?.addEventListener('click', () => this.onAddFolder());
    this.root.querySelector('#update')?.addEventListener('click', () => void this.onUpdate());
    const auto = this.root.querySelector('#auto') as HTMLInputElement | null;
    if (auto) {
      void this.updates.autoEnabled().then((on) => (auto.checked = on));
      auto.addEventListener('change', () => void this.updates.setAuto(auto.checked));
    }
    this.renderBanner(this.updates.current);
    this.root.querySelector('#ver')?.addEventListener('click', () => showReleaseNotes(notesSince(null, this.version).slice(0, 3)));
  }

  private renderList(): void {
    const list = this.root.querySelector('#books') as HTMLElement | null;
    if (!list) return;
    const shown = filterAndSort(this.books, { query: this.query, status: this.status, sort: this.sort });
    list.innerHTML =
      shown.map((b) => this.card(b)).join('') ||
      (this.books.length === 0
        ? '<p class="empty">الأرشيف فاضي. اضغط "إضافة كتب" واختار PDF.</p>'
        : '<p class="empty">مفيش كتب مطابقة.</p>');
    list.querySelectorAll<HTMLElement>('[data-act]').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const id = el.dataset.id as string;
        if (el.dataset.act === 'relink') void this.onRelink(id);
        else if (el.dataset.act === 'remove') void this.onRemove(id);
        else if (el.dataset.act === 'open') void this.onOpen(id);
      });
    });
  }

  private async showHistory(): Promise<void> {
    const [items, totals] = await Promise.all([this.history.recent(100), this.history.totals()]);
    const fmt = new Intl.DateTimeFormat(navigator.language || 'ar', { dateStyle: 'medium', timeStyle: 'short' });
    const dlg = document.createElement('dialog');
    dlg.className = 'toc';
    dlg.innerHTML = `<h3>🕘 سجل القراءة</h3>
      <p class="meta">${totals.sessions} جلسة · ${esc(formatDuration(totals.seconds))} · ${totals.books} كتاب</p>
      <div class="toc-list">${
        items.length
          ? items
              .map(
                (h) =>
                  `<div class="hrow"><b>${esc(h.title)}</b><small>${esc(fmt.format(new Date(h.openedAt)))} · صفحة ${h.startPage} ← ${h.endPage} · ${esc(formatDuration(h.activeSeconds))}</small></div>`,
              )
              .join('')
          : '<p class="empty">لسه مفيش جلسات قراءة.</p>'
      }</div><div class="row"><button data-close="1">إغلاق</button></div>`;
    dlg.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).dataset?.close) {
        dlg.close();
        dlg.remove();
      }
    });
    dlg.addEventListener('cancel', () => dlg.remove());
    document.body.appendChild(dlg);
    dlg.showModal();
  }

  private card(b: Book): string {
    const status =
      b.fileStatus === 'ok'
        ? ''
        : `<div class="warn">${b.fileStatus === 'missing' ? 'الملف مش موجود' : 'الصلاحية على الملف اتسحبت'}</div>
           <button data-act="relink" data-id="${esc(b.id)}">حدد الملف تاني</button>`;
    return `<article class="card ${b.fileStatus !== 'ok' ? 'bad' : ''}">
      <div class="title" data-act="open" data-id="${esc(b.id)}">${esc(b.title)}</div>
      <div class="meta">${esc([formatSize(b.sizeBytes), b.totalPages > 0 ? `${b.totalPages} صفحة` : ''].filter(Boolean).join(' · '))}</div>
      ${progressBar(b)}
      ${status}
      <button class="link" data-act="remove" data-id="${esc(b.id)}">حذف من الأرشيف</button>
    </article>`;
  }

  private setProgress(done: number, total: number): void {
    const el = this.root.querySelector('#progress');
    if (el) el.textContent = `جاري الإضافة… ${done} / ${total}`;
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
    if (info) {
      showReleaseNotes([{ version: info.version, notes: info.notes }]);
    }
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
      html = `⬇ بنزّل التحديث ${v}… ${pct}% (${mb(st.done)} / ${mb(st.total)} MB)`;
    } else if (st.phase === 'ready') {
      html = `🆕 التحديث ${v} جاهز <button id="upd-install">تثبيت الآن</button>`;
    } else if (st.phase === 'needs_permission') {
      html = `لازم تسمح لـ«صفحة» بتثبيت التحديثات من الإعدادات اللي اتفتحت، وبعدين ارجع هنا <button id="upd-install">تثبيت</button>`;
    } else if (st.phase === 'installing') {
      html = 'بيتثبت التحديث… التطبيق هيتقفل ويتحدّث، افتحه تاني بعدها.';
    } else if (st.phase === 'error' && st.info) {
      html = `${esc(st.error ?? 'حصل خطأ')} <button id="upd-retry">إعادة المحاولة</button>`;
    }
    el.hidden = html === '';
    el.innerHTML = html;
    el.querySelector('#upd-install')?.addEventListener('click', () => void this.updates.install());
    el.querySelector('#upd-retry')?.addEventListener('click', () => void this.updates.download());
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
      `هتتشال "${book.title}" من الأرشيف بس (التقدم والملاحظات بتتمسح). الملف الأصلي على التليفون مش هيتمسح أبداً.`,
      'احذف من الأرشيف',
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
      this.toast(book.fileStatus === 'missing' ? 'الملف مش موجود. اضغط "حدد الملف تاني".' : 'الصلاحية على الملف اتسحبت. اضغط "حدد الملف تاني".');
      return Promise.resolve();
    }
    return this.openBook(book);
  }

  /** Called when the reader closes: refresh cards (page counts etc.). */
  async refresh(): Promise<void> {
    await this.reload();
  }
}
