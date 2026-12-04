import { describe, expect, it } from 'vitest';
import { formatSize, summaryText } from './library-view';

describe('ui formatting', () => {
  it('formats sizes', () => {
    expect(formatSize(0)).toBe('');
    expect(formatSize(2048)).toBe('2 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatSize(120 * 1024 * 1024)).toBe('120 MB');
  });
  it('summarises an add result', () => {
    expect(summaryText({ added: 2, existing: 1, notPersisted: 0, failed: [] })).toBe('اتضاف 2 · موجود قبل كده 1');
    expect(summaryText({ added: 0, existing: 0, notPersisted: 0, failed: [] })).toBe('مفيش جديد');
  });
});
