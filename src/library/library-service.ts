import type { Book, BooksRepo, RelinkResult } from '../db/books-repo';
import { base64ToBytes, computeFingerprint, HEAD_BYTES } from '../files/fingerprint';
import type { FileStatus, FilesApi, PickedFile } from '../files/plugin';

export interface AddSummary {
  added: number;
  existing: number;
  notPersisted: number;
  failed: { name: string; error: string }[];
}

export type Progress = (done: number, total: number) => void;

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class LibraryService {
  constructor(
    private readonly repo: BooksRepo,
    private readonly files: FilesApi,
    private readonly now: () => number = Date.now,
  ) {}

  private async fingerprintOf(file: PickedFile): Promise<string> {
    const head = await this.files.readHead({ uri: file.uri, length: HEAD_BYTES });
    const size = head.size >= 0 ? head.size : file.size;
    return computeFingerprint(base64ToBytes(head.data), size);
  }

  async addFiles(picked: PickedFile[], treeUri: string | null = null, onProgress?: Progress): Promise<AddSummary> {
    const summary: AddSummary = { added: 0, existing: 0, notPersisted: 0, failed: [] };
    let done = 0;
    for (const file of picked) {
      try {
        const fp = await this.fingerprintOf(file);
        const { created } = await this.repo.upsertFromPick(file, fp, this.now(), treeUri);
        if (created) summary.added++;
        else summary.existing++;
        if (!file.persisted && !treeUri) summary.notPersisted++;
      } catch (e) {
        summary.failed.push({ name: file.displayName, error: errorText(e) });
      }
      onProgress?.(++done, picked.length);
    }
    return summary;
  }

  async pickAndAddFiles(onProgress?: Progress): Promise<AddSummary | null> {
    const { files } = await this.files.pickPdfs();
    if (files.length === 0) return null;
    return this.addFiles(files, null, onProgress);
  }

  /** One persisted tree grant covers every PDF inside, so no per-file permission is needed. */
  async pickAndImportFolder(onProgress?: Progress): Promise<AddSummary | null> {
    const { treeUri } = await this.files.pickFolder();
    if (!treeUri) return null;
    const { files } = await this.files.listPdfsInTree({ treeUri });
    return this.addFiles(files, treeUri, onProgress);
  }

  /** Re-checks every book's file (deleted / permission revoked) with a small concurrency. */
  async refreshStatuses(concurrency = 4): Promise<Book[]> {
    const books = await this.repo.listBooks();
    let next = 0;
    const worker = async () => {
      while (next < books.length) {
        const book = books[next++];
        let status: FileStatus;
        try {
          status = (await this.files.checkAccess({ uri: book.uri })).status;
        } catch {
          status = 'missing';
        }
        if (status !== book.fileStatus) await this.repo.setFileStatus(book.id, status);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, books.length) }, worker));
    return this.repo.listBooks();
  }

  async relink(bookId: string, file: PickedFile, force = false): Promise<RelinkResult> {
    const fp = await this.fingerprintOf(file);
    return this.repo.relink(bookId, file, fp, force);
  }

  async pickFileForRelink(): Promise<PickedFile | null> {
    const { files } = await this.files.pickPdfs();
    return files[0] ?? null;
  }

  async remove(bookId: string): Promise<void> {
    await this.repo.removeBook(bookId);
  }
}
