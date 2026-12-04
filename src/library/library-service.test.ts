import { beforeEach, describe, expect, it } from 'vitest';
import { BooksRepo } from '../db/books-repo';
import { runMigrations } from '../db/migrator';
import { createTestDb } from '../db/node-test-db';
import type { FileStatus, FilesApi, PickedFile } from '../files/plugin';
import { LibraryService } from './library-service';

const b64 = (s: string) => btoa(s);

/** In-memory fake of the native plugin: a "device" of uri -> {content,size,status}. */
function fakeFiles(device: Record<string, { content: string; size?: number; status?: FileStatus }>): FilesApi & {
  nextPick: PickedFile[];
  nextTree?: string;
  tree: PickedFile[];
} {
  const api = {
    nextPick: [] as PickedFile[],
    nextTree: undefined as string | undefined,
    tree: [] as PickedFile[],
    async pickPdfs() {
      return { files: api.nextPick };
    },
    async pickFolder() {
      return { treeUri: api.nextTree };
    },
    async listPdfsInTree() {
      return { files: api.tree };
    },
    async readHead({ uri }: { uri: string }) {
      const f = device[uri];
      if (!f || f.status === 'missing') throw new Error('MISSING');
      return { data: b64(f.content), size: f.size ?? f.content.length };
    },
    async copyToCache() {
      return { path: '/cache/x.pdf', size: 1, cached: false };
    },
    async openExternal() {},
    async setImmersive() {},
    async checkAccess({ uri }: { uri: string }) {
      const f = device[uri];
      return { status: (f ? (f.status ?? 'ok') : 'missing') as FileStatus };
    },
  };
  return api;
}

const pf = (uri: string, name = 'x.pdf', persisted = true): PickedFile => ({
  uri,
  displayName: name,
  size: 10,
  lastModified: 0,
  persisted,
});

let device: Record<string, { content: string; size?: number; status?: FileStatus }>;
let files: ReturnType<typeof fakeFiles>;
let repo: BooksRepo;
let svc: LibraryService;

beforeEach(async () => {
  const db = createTestDb();
  await runMigrations(db);
  let n = 0;
  repo = new BooksRepo(db, () => `b${++n}`);
  device = {};
  files = fakeFiles(device);
  svc = new LibraryService(repo, files, () => 1000);
});

describe('LibraryService', () => {
  it('adds picked files and reports progress', async () => {
    device['u1'] = { content: 'AAA' };
    device['u2'] = { content: 'BBB' };
    files.nextPick = [pf('u1', 'one.pdf'), pf('u2', 'two.pdf')];
    const seen: number[] = [];
    const s = await svc.pickAndAddFiles((d) => seen.push(d));
    expect(s).toMatchObject({ added: 2, existing: 0, failed: [] });
    expect(seen).toEqual([1, 2]);
    expect(await repo.listBooks()).toHaveLength(2);
  });

  it('returns null when the picker is cancelled', async () => {
    files.nextPick = [];
    expect(await svc.pickAndAddFiles()).toBeNull();
  });

  it('recognises a moved/renamed file by content and keeps one book', async () => {
    device['old'] = { content: 'SAME' };
    files.nextPick = [pf('old', 'a.pdf')];
    await svc.pickAndAddFiles();
    delete device['old'];
    device['new'] = { content: 'SAME' };
    files.nextPick = [pf('new', 'renamed.pdf')];
    const s = await svc.pickAndAddFiles();
    expect(s).toMatchObject({ added: 0, existing: 1 });
    const books = await repo.listBooks();
    expect(books).toHaveLength(1);
    expect(books[0].uri).toBe('new');
  });

  it('keeps going when one file fails and reports it', async () => {
    device['ok'] = { content: 'OK' };
    files.nextPick = [pf('bad', 'bad.pdf'), pf('ok', 'ok.pdf')];
    const s = await svc.pickAndAddFiles();
    expect(s?.added).toBe(1);
    expect(s?.failed).toEqual([{ name: 'bad.pdf', error: 'MISSING' }]);
  });

  it('counts files whose permission could not be persisted', async () => {
    device['u'] = { content: 'X' };
    files.nextPick = [pf('u', 'x.pdf', false)];
    expect((await svc.pickAndAddFiles())?.notPersisted).toBe(1);
  });

  it('imports a folder through one tree and skips duplicates', async () => {
    device['t1'] = { content: 'T1' };
    device['t2'] = { content: 'T2' };
    files.nextTree = 'content://tree/books';
    files.tree = [pf('t1', 't1.pdf'), pf('t2', 't2.pdf')];
    expect(await svc.pickAndImportFolder()).toMatchObject({ added: 2 });
    expect((await repo.listBooks())[0].treeUri).toBe('content://tree/books');
    expect(await svc.pickAndImportFolder()).toMatchObject({ added: 0, existing: 2 });
    expect(await repo.listBooks()).toHaveLength(2);
  });

  it('folder import returns null on cancel', async () => {
    files.nextTree = undefined;
    expect(await svc.pickAndImportFolder()).toBeNull();
  });

  it('marks deleted files missing and recovers when they return', async () => {
    device['u'] = { content: 'X' };
    files.nextPick = [pf('u')];
    await svc.pickAndAddFiles();
    delete device['u'];
    expect((await svc.refreshStatuses())[0].fileStatus).toBe('missing');
    device['u'] = { content: 'X' };
    expect((await svc.refreshStatuses())[0].fileStatus).toBe('ok');
  });

  it('marks revoked permission as no_permission', async () => {
    device['u'] = { content: 'X' };
    files.nextPick = [pf('u')];
    await svc.pickAndAddFiles();
    device['u'].status = 'no_permission';
    expect((await svc.refreshStatuses())[0].fileStatus).toBe('no_permission');
  });

  it('relink keeps progress and flips status back to ok', async () => {
    device['u'] = { content: 'BOOK' };
    files.nextPick = [pf('u')];
    await svc.pickAndAddFiles();
    const [book] = await repo.listBooks();
    delete device['u'];
    await svc.refreshStatuses();
    device['moved'] = { content: 'BOOK' };
    expect(await svc.relink(book.id, pf('moved', 'new-name.pdf'))).toBe('ok');
    const after = (await repo.getBook(book.id))!;
    expect(after.fileStatus).toBe('ok');
    expect(after.uri).toBe('moved');
  });

  it('relink to a different file reports mismatch', async () => {
    device['u'] = { content: 'BOOK' };
    device['other'] = { content: 'OTHER' };
    files.nextPick = [pf('u')];
    await svc.pickAndAddFiles();
    const [book] = await repo.listBooks();
    expect(await svc.relink(book.id, pf('other'))).toBe('mismatch');
  });

  it('remove deletes only the DB record', async () => {
    device['u'] = { content: 'X' };
    files.nextPick = [pf('u')];
    await svc.pickAndAddFiles();
    const [book] = await repo.listBooks();
    await svc.remove(book.id);
    expect(await repo.listBooks()).toHaveLength(0);
    expect(device['u']).toBeDefined(); // the "file" is untouched
  });
});
