/** Pure layout math for the virtualized reader (unit-tested; no DOM). */

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 5;
export const PAGE_GAP = 8;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampZoom = (z: number) => clamp(z, MIN_ZOOM, MAX_ZOOM);

export function fitWidthScale(pageW: number, viewW: number, padding = 8): number {
  return Math.max(0.1, (viewW - padding * 2) / pageW);
}

export function fitPageScale(pageW: number, pageH: number, viewW: number, viewH: number, padding = 8): number {
  return Math.max(0.1, Math.min((viewW - padding * 2) / pageW, (viewH - padding * 2) / pageH));
}

export interface Offsets {
  tops: number[];
  total: number;
}

/** Top offset of every page given per-page heights and a gap. */
export function computeOffsets(heights: number[], gap = PAGE_GAP): Offsets {
  const tops = new Array<number>(heights.length);
  let y = gap;
  for (let i = 0; i < heights.length; i++) {
    tops[i] = y;
    y += heights[i] + gap;
  }
  return { tops, total: y };
}

/** Index of the first page whose bottom edge is below `y` (binary search). */
export function pageAtOffset(tops: number[], heights: number[], y: number): number {
  let lo = 0;
  let hi = tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid] + heights[mid] < y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Pages to keep rendered: everything intersecting [scrollTop - buffer, scrollTop + viewH + buffer]. */
export function visibleRange(
  tops: number[],
  heights: number[],
  scrollTop: number,
  viewH: number,
  buffer: number,
): { first: number; last: number } {
  if (tops.length === 0) return { first: 0, last: -1 };
  const from = scrollTop - buffer;
  const to = scrollTop + viewH + buffer;
  const first = pageAtOffset(tops, heights, from);
  let last = first;
  while (last + 1 < tops.length && tops[last + 1] <= to) last++;
  return { first, last };
}

/** The page the reader is "on": the one under 35% of the viewport height. */
export function currentPageIndex(tops: number[], heights: number[], scrollTop: number, viewH: number): number {
  return pageAtOffset(tops, heights, scrollTop + viewH * 0.35);
}

/** Largest canvas scale (device pixels per CSS pixel) that keeps the bitmap under a pixel budget. */
export function outputScale(cssW: number, cssH: number, dpr: number, maxPixels = 4_000_000): number {
  const want = Math.min(Math.max(dpr, 1), 3);
  const pixels = cssW * cssH * want * want;
  // Over budget (e.g. 5x zoom on a big page): render fewer device pixels and let CSS stretch the bitmap.
  return pixels <= maxPixels ? want : Math.max(0.25, Math.sqrt(maxPixels / (cssW * cssH)));
}
