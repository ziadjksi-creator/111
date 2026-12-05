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

/** PackageInstaller.STATUS_* -> a message a person can act on. */
export function describeInstallFailure(code: number, message: string): string {
  switch (code) {
    case 3:
      return 'التثبيت اتلغى. دوس «تثبيت» تاني ووافق.';
    case 2:
      return 'أندرويد حجب التثبيت (غالبًا Play Protect أو إعدادات الأمان). اسمح بالتثبيت من «صفحة» وجرّب تاني.';
    case 5:
      return 'النسخة الجديدة متوقّعة بمفتاح توقيع مختلف عن اللي مثبّت. لازم تتثبّت يدويًا مرة.';
    case 6:
      return 'مساحة التخزين مش كفاية لتثبيت التحديث.';
    case 7:
      return 'النسخة الجديدة مش متوافقة مع جهازك.';
    default:
      return `فشل التثبيت (${code}): ${message}`;
  }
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
  ) {
    // Outcome of a system install (the app is normally killed on success, so only failures matter here).
    void this.api
      .addListener('installResult', (e) => {
        if (e.status === 'success') return;
        const info = this.state.info;
        this.autoBlocked = true; // never loop: a failed install waits for the user (or the next app start)
        this.set({ phase: 'error', info, error: describeInstallFailure(e.code, e.message) });
      })
      .catch(() => undefined);
  }

  /** Set after a failed install so the automatic flow does not retry in a loop. */
  private autoBlocked = false;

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
      if (!isNewer(info, this.currentVersion)) {
        await this.settings.set('update.lastCheck', String(this.now()));
        this.set({ phase: 'idle' });
        return false;
      }
      // a newer build is waiting: do NOT start the 6 h quiet period, so it is picked up again at the next start
      // even if the installation had to be postponed (e.g. you were reading)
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

  /**
   * The hands-off part: once a verified update is ready, install it by itself as soon as `canInstallNow()` says
   * the app is idle (not while reading). Also resumes after the user came back from the "allow installs" screen.
   */
  async autoInstall(canInstallNow: () => boolean): Promise<void> {
    if (this.autoBlocked || !(await this.autoEnabled())) return;
    const ph = this.state.phase;
    if ((ph === 'ready' || ph === 'needs_permission') && canInstallNow()) await this.install();
  }

  /** Whole automatic cycle: check (throttled) -> download -> install when idle. Every failure stays silent. */
  async runAutomatic(canInstallNow: () => boolean): Promise<void> {
    const ph = this.state.phase;
    if (ph === 'downloading' || ph === 'installing') return;
    if (ph === 'ready' || ph === 'needs_permission') return this.autoInstall(canInstallNow);
    if (await this.checkIfDue()) {
      if (this.state.phase === 'downloading') await this.download();
    }
    await this.autoInstall(canInstallNow);
  }
}
