import { registerPlugin } from '@capacitor/core';

export interface UpdateInfo {
  version: string;
  /** versionCode of the published build (major*10000 + minor*100 + patch). */
  code: number;
  size: number;
  sha256: string;
  notes: string[];
}

export interface UpdaterApi {
  /** Reads version.json from the fixed release location. The URL is hard-coded natively; JS cannot choose it. */
  check(): Promise<UpdateInfo>;
  /** Downloads the APK that `check()` described and verifies size + SHA-256. */
  download(): Promise<{ size: number }>;
  /** Hands the verified APK to the system installer. */
  install(): Promise<{ status: 'started' | 'needs_permission' }>;
  addListener(event: 'downloadProgress', cb: (e: { done: number; total: number }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'installResult', cb: (e: { status: string; code: number; message: string }) => void): Promise<{ remove(): Promise<void> }>;
}

export const SafhaUpdater = registerPlugin<UpdaterApi>('SafhaUpdater');
