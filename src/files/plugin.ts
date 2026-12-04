import { registerPlugin } from '@capacitor/core';

export interface PickedFile {
  uri: string;
  displayName: string;
  size: number; // -1 if unknown
  lastModified: number; // epoch ms, 0 if unknown
  persisted: boolean; // false => grant could not be persisted (will not survive restart)
}

export type FileStatus = 'ok' | 'missing' | 'no_permission';

export interface FilesApi {
  pickPdfs(): Promise<{ files: PickedFile[] }>;
  pickFolder(): Promise<{ treeUri?: string; persisted?: boolean }>;
  listPdfsInTree(opts: { treeUri: string }): Promise<{ files: PickedFile[] }>;
  readHead(opts: { uri: string; length?: number }): Promise<{ data: string; size: number }>;
  copyToCache(opts: { uri: string; key: string; maxBytes?: number }): Promise<{ path: string; size: number; cached: boolean }>;
  checkAccess(opts: { uri: string }): Promise<{ status: FileStatus }>;
  openExternal(opts: { url: string }): Promise<void>;
  setImmersive(opts: { enabled: boolean }): Promise<void>;
}

export const SafhaFiles = registerPlugin<FilesApi>('SafhaFiles');
