import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsRepo } from '../db/settings-repo';
import { runMigrations } from '../db/migrator';
import { createTestDb } from '../db/node-test-db';
import { UpdateService, describeError, isNewer, versionCode, type UpdateState } from './update-service';
import type { UpdateInfo, UpdaterApi } from './updater-api';

const info = (version: string): UpdateInfo => ({ version, code: versionCode(version), size: 1000, sha256: 'x', notes: ['n'] });

function fakeApi(remote: UpdateInfo, over: Partial<UpdaterApi> = {}): UpdaterApi & { calls: string[] } {
  const calls: string[] = [];
  const api = {
    calls,
    check: vi.fn(async () => (calls.push('check'), remote)),
    download: vi.fn(async () => (calls.push('download'), { size: 1000 })),
    install: vi.fn(async () => (calls.push('install'), { status: 'started' as const })),
    addListener: vi.fn(async () => ({ remove: async () => undefined })),
    ...over,
  };
  return api as unknown as UpdaterApi & { calls: string[] };
}

let settings: SettingsRepo;
let t = 100 * 3600_000;
beforeEach(async () => {
  const db = createTestDb();
  await runMigrations(db);
  settings = new SettingsRepo(db);
  t = 100 * 3600_000;
});

describe('version helpers', () => {
  it('matches the gradle formula', () => {
    expect(versionCode('0.6.0')).toBe(600);
    expect(versionCode('1.2.3')).toBe(10203);
  });
  it('compares numerically', () => {
    expect(isNewer(info('0.10.0'), '0.9.0')).toBe(true);
    expect(isNewer(info('0.6.0'), '0.6.0')).toBe(false);
    expect(isNewer(info('0.5.9'), '0.6.0')).toBe(false);
  });
});

describe('UpdateService', () => {
  it('detects a newer build and moves to downloading', async () => {
    const api = fakeApi(info('0.7.0'));
    const s = new UpdateService(api, settings, '0.6.0', () => t);
    expect(await s.checkIfDue()).toBe(true);
    expect(s.current.phase).toBe('downloading');
    await s.download();
    expect(s.current.phase).toBe('ready');
    await s.install();
    expect(s.current.phase).toBe('installing');
    expect(api.calls).toEqual(['check', 'download', 'install']);
  });
  it('stays idle when already on the latest', async () => {
    const s = new UpdateService(fakeApi(info('0.6.0')), settings, '0.6.0', () => t);
    expect(await s.checkIfDue()).toBe(false);
    expect(s.current.phase).toBe('idle');
  });
  it('throttles background checks to every 6 hours but a forced check always runs', async () => {
    const api = fakeApi(info('0.6.0'));
    const s = new UpdateService(api, settings, '0.6.0', () => t);
    await s.checkIfDue();
    t += 60_000;
    await s.checkIfDue();
    expect(api.calls.filter((c) => c === 'check').length).toBe(1);
    await s.checkIfDue(true);
    expect(api.calls.filter((c) => c === 'check').length).toBe(2);
    t += 7 * 3600_000;
    await s.checkIfDue();
    expect(api.calls.filter((c) => c === 'check').length).toBe(3);
  });
  it('does nothing in the background when auto-update is switched off', async () => {
    const api = fakeApi(info('0.7.0'));
    const s = new UpdateService(api, settings, '0.6.0', () => t);
    await s.setAuto(false);
    expect(await s.checkIfDue()).toBe(false);
    expect(api.calls).toEqual([]);
    expect(await s.checkIfDue(true)).toBe(true); // manual check still works
  });
  it('background failures are silent, manual failures are shown', async () => {
    const api = fakeApi(info('0.7.0'), { check: vi.fn(async () => { throw new Error('Unable to resolve host'); }) });
    const s = new UpdateService(api, settings, '0.6.0', () => t);
    await s.checkIfDue();
    expect(s.current.phase).toBe('idle');
    await s.checkIfDue(true);
    expect(s.current.phase).toBe('error');
    expect(s.current.error).toBe('مفيش نت دلوقتي، هحاول تاني بعدين');
  });
  it('reports a failed download and a missing install permission', async () => {
    const api = fakeApi(info('0.7.0'), {
      download: vi.fn(async () => { throw new Error('SHA-256 mismatch'); }),
      install: vi.fn(async () => ({ status: 'needs_permission' as const })),
    });
    const s = new UpdateService(api, settings, '0.6.0', () => t);
    await s.checkIfDue();
    await s.download();
    expect(s.current.phase).toBe('error');
    expect(s.current.error).toContain('مش مطابق');
    await s.install();
    expect(s.current.phase).toBe('needs_permission');
  });
  it('notifies subscribers and forwards download progress', async () => {
    let progress: ((e: { done: number; total: number }) => void) | undefined;
    const api = fakeApi(info('0.7.0'), {
      addListener: vi.fn(async (_n: string, cb: unknown) => { progress = cb as typeof progress; return { remove: async () => undefined }; }) as never,
      download: vi.fn(async () => { progress?.({ done: 500, total: 1000 }); return { size: 1000 }; }),
    });
    const s = new UpdateService(api, settings, '0.6.0', () => t);
    const seen: UpdateState[] = [];
    s.subscribe((x) => seen.push(x));
    await s.checkIfDue();
    await s.download();
    expect(seen.some((x) => x.phase === 'downloading' && x.done === 500)).toBe(true);
    expect(seen[seen.length - 1].phase).toBe('ready');
  });
  it('error text helper', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
  });
});

describe('hands-off flow (runAutomatic)', () => {
  it('checks, downloads and installs by itself when the app is idle', async () => {
    const api = fakeApi(info('0.9.0'));
    const svc = new UpdateService(api, settings, '0.8.0', () => t);
    await svc.runAutomatic(() => true);
    expect(api.calls).toEqual(['check', 'download', 'install']);
    expect(svc.current.phase).toBe('installing');
  });

  it('downloads but postpones the install while a book is open, then installs when you stop reading', async () => {
    const api = fakeApi(info('0.9.0'));
    const svc = new UpdateService(api, settings, '0.8.0', () => t);
    await svc.runAutomatic(() => false);
    expect(api.calls).toEqual(['check', 'download']);
    expect(svc.current.phase).toBe('ready');
    await svc.autoInstall(() => true);
    expect(api.calls).toEqual(['check', 'download', 'install']);
  });

  it('does not install by itself when automatic updates are switched off', async () => {
    await settings.set('update.auto', '0');
    const api = fakeApi(info('0.9.0'));
    const svc = new UpdateService(api, settings, '0.8.0', () => t);
    await svc.runAutomatic(() => true);
    expect(api.calls).toEqual([]);
  });

  it('asks again for a pending update at the next start (no 6 h quiet period while an update is waiting)', async () => {
    const api = fakeApi(info('0.9.0'));
    await new UpdateService(api, settings, '0.8.0', () => t).runAutomatic(() => false);
    const api2 = fakeApi(info('0.9.0'));
    t += 60_000; // one minute later, new app start
    await new UpdateService(api2, settings, '0.8.0', () => t).runAutomatic(() => true);
    expect(api2.calls).toEqual(['check', 'download', 'install']);
  });

  it('keeps the 6 h quiet period when already up to date', async () => {
    const api = fakeApi(info('0.8.0'));
    const svc = new UpdateService(api, settings, '0.8.0', () => t);
    await svc.runAutomatic(() => true);
    await svc.runAutomatic(() => true);
    expect(api.calls).toEqual(['check']);
  });

  it('after the user allowed installs and came back, installs without another tap', async () => {
    let first = true;
    const api = fakeApi(info('0.9.0'), {
      install: vi.fn(async () => (first ? ((first = false), { status: 'needs_permission' as const }) : { status: 'started' as const })),
    });
    const svc = new UpdateService(api, settings, '0.8.0', () => t);
    await svc.runAutomatic(() => true);
    expect(svc.current.phase).toBe('needs_permission');
    await svc.runAutomatic(() => true); // app resumed
    expect(svc.current.phase).toBe('installing');
  });

  it('a failed install shows the reason and is not retried in a loop', async () => {
    let cb: ((e: { status: string; code: number; message: string }) => void) | undefined;
    const api = fakeApi(info('0.9.0'), {
      addListener: vi.fn(async (ev: string, f: never) => {
        if (ev === 'installResult') cb = f;
        return { remove: async () => undefined };
      }) as never,
    });
    const svc = new UpdateService(api, settings, '0.8.0', () => t);
    await svc.runAutomatic(() => true);
    await Promise.resolve();
    cb?.({ status: 'failure', code: 5, message: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' });
    expect(svc.current.phase).toBe('error');
    expect(svc.current.error).toMatch(/توقيع/);
    const calls = api.calls.length;
    await svc.autoInstall(() => true);
    expect(api.calls.length).toBe(calls);
  });
});
