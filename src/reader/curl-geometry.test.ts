import { describe, expect, it } from 'vitest';
import { applyTransform, curlAt, progressFromDrag, reflection, shouldComplete, sideOf } from './curl-geometry';

const W = 400, H = 800;

describe('curl geometry', () => {
  it('progress 0 leaves the page flat (no lift)', () => {
    expect(sideOf(curlAt(W, H, 0), 5, 5)).toBeGreaterThan(0);
    const c = curlAt(W, H, 0);
    expect(c.len).toBeLessThan(1e-6);
    expect(c.p).toEqual({ x: W, y: H });
  });
  it('progress 1: the fold has left the page, so the whole page is turned (no flat part)', () => {
    const c = curlAt(W, H, 1);
    for (const [x, y] of [[0, 0], [0, H], [W, 0], [W, H]]) expect(sideOf(c, x, y)).toBeLessThan(0);
  });
  it('mid progress folds diagonally, lifting the corner above the bottom edge', () => {
    const c = curlAt(W, H, 0.5);
    expect(c.p.y).toBeLessThan(H);
    expect(Math.abs(c.n.y)).toBeGreaterThan(0.05);
    expect(sideOf(c, W, H)).toBeLessThan(0); // the dragged corner is in the lifted region
    expect(sideOf(c, 0, 0)).toBeGreaterThan(0); // the spine side stays flat
  });
  it('reflection is an involution that maps C onto P and fixes the fold line', () => {
    const c = curlAt(W, H, 0.4);
    const r = reflection(c);
    const toP = applyTransform(r, W, H);
    expect(toP.x).toBeCloseTo(c.p.x, 6);
    expect(toP.y).toBeCloseTo(c.p.y, 6);
    const back = applyTransform(r, toP.x, toP.y);
    expect(back.x).toBeCloseTo(W, 6);
    expect(back.y).toBeCloseTo(H, 6);
    const onFold = applyTransform(r, c.m.x, c.m.y);
    expect(onFold.x).toBeCloseTo(c.m.x, 6);
    expect(onFold.y).toBeCloseTo(c.m.y, 6);
  });
  it('drag maps monotonically to progress and clamps', () => {
    expect(progressFromDrag(-50, W)).toBe(0);
    expect(progressFromDrag(100, W)).toBeLessThan(progressFromDrag(200, W));
    expect(progressFromDrag(99999, W)).toBe(1);
  });
  it('release: flick decides, otherwise 30% threshold', () => {
    expect(shouldComplete(0.1, 0.8)).toBe(true);
    expect(shouldComplete(0.9, -0.8)).toBe(false);
    expect(shouldComplete(0.31, 0)).toBe(true);
    expect(shouldComplete(0.2, 0)).toBe(false);
  });
});
