import { describe, expect, it } from 'vitest';
import { APP_VERSION, updateUrl, versionLabel } from './app-info';

describe('app-info', () => {
  it('formats the version label with a v prefix', () => {
    expect(versionLabel('1.2.3')).toBe('v1.2.3');
  });
  it('exposes a semver-like package version', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    expect(versionLabel()).toBe(`v${APP_VERSION}`);
  });
  it('builds a cache-busted https github update link', () => {
    const u = updateUrl(123);
    expect(u.startsWith('https://github.com/')).toBe(true);
    expect(u.endsWith('safha.apk?t=123')).toBe(true);
  });
});
