import { Capacitor } from '@capacitor/core';
import { APP_VERSION } from './app-info';
import { BooksRepo } from './db/books-repo';
import { openCapacitorDb } from './db/capacitor-db';
import { runMigrations } from './db/migrator';
import { SafhaFiles } from './files/plugin';
import { LibraryService } from './library/library-service';
import { LibraryView } from './ui/library-view';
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
  await new LibraryView(root, repo, service, SafhaFiles, APP_VERSION).start();
}

boot().catch((e) => {
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  root.innerHTML = `<h1>صفحة</h1><p class="warn">التطبيق مقدرش يبدأ</p><pre dir="ltr">${msg.replace(/</g, '&lt;')}</pre>`;
});
