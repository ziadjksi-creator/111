import { Capacitor } from '@capacitor/core';
import { APP_VERSION } from './app-info';
import { BooksRepo } from './db/books-repo';
import { CoversRepo } from './db/covers-repo';
import { HistoryRepo } from './db/history-repo';
import { ProgressRepo } from './db/progress-repo';
import { SafhaUpdater } from './update/updater-api';
import { UpdateService } from './update/update-service';
import { SettingsRepo } from './db/settings-repo';
import { ReaderView } from './reader/reader-view';
import { openCapacitorDb } from './db/capacitor-db';
import { runMigrations } from './db/migrator';
import { SafhaFiles } from './files/plugin';
import { LibraryService } from './library/library-service';
import { LibraryView } from './ui/library-view';
import { maybeShowWhatsNew } from './ui/whats-new';
import './style.css';

const root = document.getElementById('app') as HTMLElement;
document.documentElement.dir = navigator.language.toLowerCase().startsWith('ar') ? 'rtl' : 'ltr';

async function boot(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    root.innerHTML = '<h1>صفحة</h1><p>التطبيق ده شغّال على أندرويد بس (الوصول للملفات والـ SQLite محتاجين الـ native).</p>';
    return;
  }
  const db = await openCapacitorDb();
  await runMigrations(db);
  const repo = new BooksRepo(db);
  const service = new LibraryService(repo, SafhaFiles);
  const settings = new SettingsRepo(db);
  const covers = new CoversRepo(db);
  const updates = new UpdateService(SafhaUpdater, settings, APP_VERSION);
  const libraryRoot = document.createElement('div');
  root.replaceChildren(libraryRoot);
  const reader = new ReaderView(document.body, SafhaFiles, repo, settings, new ProgressRepo(db), () => {
    libraryRoot.hidden = false;
    void library.refresh();
    void updates.autoInstall(() => true); // an update that was waiting for you to stop reading
  }, covers);
  const library = new LibraryView(libraryRoot, repo, service, SafhaFiles, APP_VERSION, async (book) => {
    libraryRoot.hidden = true;
    await reader.open(book);
  }, new HistoryRepo(db), updates, covers);
  await library.start();
  // Hands-off updates: check -> download -> install by itself, but never while a book is open.
  const autoUpdate = (): void => void updates.runAutomatic(() => !libraryRoot.hidden);
  autoUpdate();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) autoUpdate();
  });
  window.setInterval(autoUpdate, 30 * 60 * 1000);
  await maybeShowWhatsNew(settings, APP_VERSION, (await repo.listBooks()).length > 0);
}

boot().catch((e) => {
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  root.innerHTML = `<h1>صفحة</h1><p class="warn">التطبيق مقدرش يبدأ</p><pre dir="ltr">${msg.replace(/</g, '&lt;')}</pre>`;
});
