import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  computeOffsets,
  currentPageIndex,
  fitPageScale,
  fitWidthScale,
  outputScale,
  pageAtOffset,
  visibleRange,
} from './layout';

const heights = (n: number, h = 100) => new Array<number>(n).fill(h);

describe('layout', () => {
  it('computes offsets with gaps', () => {
    const { tops, total } = computeOffsets([100, 200, 100], 10);
    expect(tops).toEqual([10, 120, 330]);
    expect(total).toBe(440);
  });

  it('finds the page at an offset', () => {
    const h = heights(10);
    const { tops } = computeOffsets(h, 8);
    expect(pageAtOffset(tops, h, 0)).toBe(0);
    expect(pageAtOffset(tops, h, tops[5] + 1)).toBe(5);
    expect(pageAtOffset(tops, h, 1e9)).toBe(9);
  });

  it('visible range covers viewport plus buffer and is clamped to the document', () => {
    const h = heights(1000);
    const { tops } = computeOffsets(h, 8);
    const r = visibleRange(tops, h, 5000, 800, 800);
    expect(r.first).toBeLessThanOrEqual(Math.floor((5000 - 800) / 108));
    expect(tops[r.last]).toBeLessThanOrEqual(5000 + 800 + 800);
    expect(r.last - r.first).toBeLessThan(30); // virtualized: never the whole book
    expect(visibleRange(tops, h, 0, 800, 800).first).toBe(0);
    const end = visibleRange(tops, h, 1e9, 800, 800);
    expect(end.last).toBe(999);
  });

  it('handles an empty document', () => {
    expect(visibleRange([], [], 0, 800, 800)).toEqual({ first: 0, last: -1 });
  });

  it('current page uses the upper part of the viewport', () => {
    const h = heights(10);
    const { tops } = computeOffsets(h, 8);
    expect(currentPageIndex(tops, h, 0, 600)).toBe(1); // 35% of 600 = 210 -> second page
    expect(currentPageIndex(tops, h, tops[4], 100)).toBe(4);
  });

  it('fit scales', () => {
    expect(fitWidthScale(600, 416, 8)).toBeCloseTo(400 / 600);
    expect(fitPageScale(600, 800, 416, 1000, 8)).toBeCloseTo(400 / 600);
    expect(fitPageScale(600, 800, 1000, 416, 8)).toBeCloseTo(400 / 800);
  });

  it('clamps zoom', () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(clampZoom(1.5)).toBe(1.5);
  });

  it('keeps canvas bitmaps under the pixel budget', () => {
    expect(outputScale(400, 600, 2.75)).toBeCloseTo(2.75); // 400*600*7.56 = 1.8M ok
    const s = outputScale(2000, 3000, 3);
    expect(2000 * 3000 * s * s).toBeLessThanOrEqual(4_000_001);
    expect(outputScale(100, 100, 0.5)).toBe(1);
    expect(outputScale(100000, 100000, 2)).toBe(0.25); // floor, never zero
  });
});
