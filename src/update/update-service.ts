import type { SettingsRepo } from '../db/settings-repo';
import type { UpdateInfo, UpdaterApi } from './updater-api';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** "0.6.0" -> 600 (same formula as android/app/build.gradle). */
export function versionCode(v: string): number {
  const [a, b, c] = v.split('.').map((n) => parseInt(n, 10) || 0);
  return a * 10000 + b * 100 + c;
}

export function isNewer(remote: UpdateInfo, currentVersion: string): boolean {
  return remote.code > versionCode(currentVersion);
}

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'installing' | 'needs_permission' | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  info?: UpdateInfo;
  done?: number;
  total?: number;
  error?: string;
}

export function describeError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/unable to resolve|timeout|timed out|network|connect|failed to connect|unknownhost/i.test(m)) return 'مفيش نت دلوقتي، هحاول تاني بعدين';
  if (/sha|checksum|mismatch/i.test(m)) return 'الملف اللي نزل مش مطابق، هحاول تاني بعدين';
  return m;
}

/**
 * Update flow: check (throttled) -> download in the background -> install on request.
 * All network access happens natively against one fixed release location; this class only drives it.
 */
export class UpdateService {
  private state: UpdateState = { phase: 'idle' };
  private readonly listeners = new Set<(s: UpdateState) => void>();
  private busy = false;

  constructor(
    private readonly api: UpdaterApi,
    private readonly settings: SettingsRepo,
    private readonly currentVersion: string,
    private readonly now: () => number = Date.now,
  ) {}

  get current(): UpdateState {
    return this.state;
  }

  subscribe(cb: (s: UpdateState) => void): () => void {
    this.listeners.add(cb);
    cb(this.state);
    return () => this.listeners.delete(cb);
  }

  private set(s: UpdateState): void {
    this.state = s;
    for (const cb of this.listeners) cb(s);
  }

  async autoEnabled(): Promise<boolean> {
    return (await this.settings.get('update.auto', '1')) === '1';
  }

  async setAuto(on: boolean): Promise<void> {
    await this.settings.set('update.auto', on ? '1' : '0');
  }

  /** Background check on app start / resume. Silent on failure. Returns true if a newer build is available. */
  async checkIfDue(force = false): Promise<boolean> {
    if (this.busy) return false;
    if (!force) {
      if (!(await this.autoEnabled())) return false;
      const last = Number(await this.settings.get('update.lastCheck', '0'));
      if (this.now() - last < CHECK_EVERY_MS) return this.state.phase === 'ready' || this.state.phase === 'downloading';
    }
    this.busy = true;
    try {
      this.set({ phase: 'checking' });
      const info = await this.api.check();
      await this.settings.set('update.lastCheck', String(this.now()));
      if (!isNewer(info, this.currentVersion)) {
        this.set({ phase: 'idle' });
        return false;
      }
      this.set({ phase: 'downloading', info, done: 0, total: info.size });
      return true;
    } catch (e) {
      this.set({ phase: force ? 'error' : 'idle', error: describeError(e) });
      return false;
    } finally {
      this.busy = false;
    }
  }

  /** Downloads the APK found by checkIfDue(). */
  async download(): Promise<void> {
    const info = this.state.info;
    if (!info || this.busy) return;
    this.busy = true;
    const sub = await this.api.addListener('downloadProgress', (e) => {
      if (this.state.phase === 'downloading') this.set({ ...this.state, done: e.done, total: e.total });
    });
    try {
      this.set({ phase: 'downloading', info, done: 0, total: info.size });
      await this.api.download();
      this.set({ phase: 'ready', info });
    } catch (e) {
      this.set({ phase: 'error', info, error: describeError(e) });
    } finally {
      await sub.remove();
      this.busy = false;
    }
  }

  async install(): Promise<void> {
    const info = this.state.info;
    if (!info || this.state.phase === 'installing') return;
    try {
      const r = await this.api.install();
      this.set(r.status === 'needs_permission' ? { phase: 'needs_permission', info } : { phase: 'installing', info });
    } catch (e) {
      this.set({ phase: 'error', info, error: describeError(e) });
    }
  }
}
