// Visual harness for the library UI: fake data, real LibraryView + real CSS.
import '../../src/style.css';
import { LibraryView } from '../../src/ui/library-view';
import type { Book } from '../../src/db/books-repo';

const now = Date.now();
const day = 86400000;
const mk = (i: number, title: string, o: Partial<Book> = {}): Book => ({
  id: `b${i}`, fingerprint: `f${i}`, uri: `content://x/${i}`, treeUri: null, displayName: `${title}.pdf`, title,
  sizeBytes: 8_000_000 + i * 1_300_000, lastModified: now, totalPages: 120 + i * 37, addedAt: now - i * day,
  startDate: null, finishedDate: null, lastPage: 1, furthestPage: 1, lastOpenedAt: null, fileStatus: 'ok', ...o,
});
const books: Book[] = [
  mk(1, 'الأسود يليق بك', { lastOpenedAt: now - 3600_000, lastPage: 84, furthestPage: 90, totalPages: 260 }),
  mk(2, 'Clean Code', { lastOpenedAt: now - 2 * day, lastPage: 210, furthestPage: 210, totalPages: 464 }),
  mk(3, 'مقدمة ابن خلدون', { lastOpenedAt: now - 9 * day, finishedDate: now - 8 * day, lastPage: 500, furthestPage: 500, totalPages: 500 }),
  mk(4, 'Atomic Habits'),
  mk(5, 'رحلة ابن بطوطة'),
  mk(6, 'The Pragmatic Programmer — 20th Anniversary Edition', { lastOpenedAt: now - 20 * day, lastPage: 40, furthestPage: 55, totalPages: 352 }),
  mk(7, 'كتاب مفقود', { fileStatus: 'missing' }),
];

const params = new URLSearchParams(location.search);
const covered = new Map<string, string>();
function cover(text: string, hue: number): string {
  const c = document.createElement('canvas');
  c.width = 280; c.height = 373;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fbfaf5'; g.fillRect(0, 0, 280, 373);
  g.fillStyle = `hsl(${hue} 45% 32%)`; g.fillRect(0, 0, 280, 120);
  g.fillStyle = '#fff'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center'; g.fillText(text, 140, 70);
  g.fillStyle = '#ccc';
  for (let y = 150; y < 340; y += 16) g.fillRect(30, y, 220, 5);
  return c.toDataURL('image/jpeg', 0.7);
}
covered.set('b1', cover('الأسود يليق بك', 10));
covered.set('b2', cover('Clean Code', 200));
covered.set('b3', cover('ابن خلدون', 40));

const fakeRepo = { listBooks: async () => (params.get('empty') ? [] : books) };
const fakeService = { refreshStatuses: async () => (params.get('empty') ? [] : books) };
const fakeHistory = {
  recent: async () => [
    { bookId: 'b1', title: 'الأسود يليق بك', openedAt: now - 3600_000, startPage: 70, endPage: 84, activeSeconds: 1500 },
    { bookId: 'b2', title: 'Clean Code', openedAt: now - 2 * day, startPage: 190, endPage: 210, activeSeconds: 2400 },
  ],
  totals: async () => ({ sessions: 14, seconds: 36000, books: 3 }),
};
type Cb = (s: unknown) => void;
const state = { phase: params.get('upd') ?? 'idle', info: { version: '0.9.0', notes: ['x'], size: 26_000_000, code: 900 }, done: 11_000_000, total: 26_000_000 };
const fakeUpdates = {
  current: state,
  subscribe(cb: Cb) { cb(state); return () => undefined; },
  checkIfDue: async () => false,
  download: async () => undefined,
  install: async () => undefined,
  autoEnabled: async () => true,
  setAuto: async () => undefined,
};
const fakeCovers = { all: async () => (params.get('nocovers') ? new Map() : covered) };

const root = document.getElementById('app') as HTMLElement;
const view = new LibraryView(
  root, fakeRepo as never, fakeService as never, { openExternal: async () => undefined } as never, '0.9.0',
  async () => undefined, fakeHistory as never, fakeUpdates as never, fakeCovers as never,
);
void view.start().then(() => ((window as unknown as { __ready: boolean }).__ready = true));
