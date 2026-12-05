import { describe, expect, it } from 'vitest';
import { GestureRecognizer, palmSize, pinchDistance, poseOf, type Hand, type Pt } from './gestures';

/** Builds a synthetic upright hand: wrist at (cx, cy), palm size 0.2. fingers = which of index/middle/ring/pinky are straight. */
function hand(cx: number, cy: number, fingers: [boolean, boolean, boolean, boolean], pinch = 0.8): Hand {
  const pts: Pt[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy }));
  const P = 0.2;
  pts[0] = { x: cx, y: cy };
  const knuckleX = [-0.06, -0.02, 0.02, 0.06];
  const ids = [
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20],
  ];
  ids.forEach((f, k) => {
    const x = cx + knuckleX[k];
    pts[f[0]] = { x, y: cy - P };
    pts[f[1]] = { x, y: cy - P - 0.05 };
    if (fingers[k]) {
      pts[f[2]] = { x, y: cy - P - 0.09 };
      pts[f[3]] = { x, y: cy - P - 0.13 };
    } else {
      pts[f[2]] = { x, y: cy - P - 0.02 }; // curled back toward the palm
      pts[f[3]] = { x, y: cy - P + 0.03 };
    }
  });
  pts[4] = { x: pts[8].x - pinch * P, y: pts[8].y }; // thumb tip, `pinch` palm-units from the index tip
  return pts;
}

const OPEN: [boolean, boolean, boolean, boolean] = [true, true, true, true];
const TWO: [boolean, boolean, boolean, boolean] = [true, true, false, false];
const ZOOM: [boolean, boolean, boolean, boolean] = [true, false, false, false];

describe('poses', () => {
  it('recognises open hand and pinch pose', () => {
    expect(poseOf(hand(0.5, 0.7, OPEN))).toBe('open');
    expect(poseOf(hand(0.5, 0.7, ZOOM))).toBe('pinch');
    expect(poseOf(hand(0.5, 0.7, TWO))).toBe('two');
    expect(poseOf(hand(0.5, 0.7, [false, false, false, false]))).toBe('other');
  });
  it('measures in palm units (distance from camera does not matter)', () => {
    const h = hand(0.5, 0.7, ZOOM, 1);
    expect(palmSize(h)).toBeCloseTo(0.2);
    expect(pinchDistance(h)).toBeCloseTo(1);
  });
});

describe('swipe', () => {
  const run = (g: GestureRecognizer, xs: number[], dt = 60, t0 = 0) =>
    xs.flatMap((x, i) => g.update(t0 + i * dt, hand(x, 0.7, OPEN)));

  it('fires once for a fast right/left sweep', () => {
    const r = run(new GestureRecognizer(), [0.3, 0.38, 0.46, 0.54, 0.62, 0.7]);
    expect(r).toEqual([{ type: 'swipe', dir: 'right' }]);
    const l = run(new GestureRecognizer(), [0.7, 0.62, 0.54, 0.46, 0.38, 0.3]);
    expect(l).toEqual([{ type: 'swipe', dir: 'left' }]);
  });
  it('ignores a slow drift and a mostly-vertical move', () => {
    expect(run(new GestureRecognizer(), [0.3, 0.32, 0.34, 0.36, 0.38, 0.4, 0.42, 0.44, 0.46, 0.48, 0.5], 150)).toEqual([]);
    const g = new GestureRecognizer();
    const ev = [0.3, 0.38, 0.46, 0.54, 0.62].flatMap((x, i) => g.update(i * 60, hand(x, 0.9 - i * 0.12, OPEN)));
    expect(ev).toEqual([]);
  });
  it('does not fire again on the way back (cooldown)', () => {
    const g = new GestureRecognizer();
    const fwd = run(g, [0.3, 0.38, 0.46, 0.54, 0.62, 0.7]);
    const back = run(g, [0.62, 0.54, 0.46, 0.38, 0.3], 60, 400);
    expect([...fwd, ...back]).toEqual([{ type: 'swipe', dir: 'right' }]);
  });
  it('a pinch pose never swipes', () => {
    const g = new GestureRecognizer();
    const ev = [0.2, 0.4, 0.6, 0.8].flatMap((x, i) => g.update(i * 60, hand(x, 0.7, ZOOM)));
    expect(ev.filter((e) => e.type === 'swipe')).toEqual([]);
  });
});

describe('zoom', () => {
  it('arms after a hold, then follows the pinch spread, then ends', () => {
    const g = new GestureRecognizer();
    const ev: ReturnType<GestureRecognizer['update']> = [];
    for (let t = 0; t < 250; t += 50) ev.push(...g.update(t, hand(0.5, 0.7, ZOOM, 0.5)));
    expect(ev).toEqual([]); // still arming
    ev.push(...g.update(250, hand(0.5, 0.7, ZOOM, 0.5)));
    expect(ev[0]).toMatchObject({ type: 'zoom' });
    let last = 1;
    for (let t = 300; t < 1500; t += 50) {
      for (const e of g.update(t, hand(0.5, 0.7, ZOOM, 1.0))) if (e.type === 'zoom') last = e.factor;
    }
    expect(last).toBeGreaterThan(1.8); // spread to 2x the starting gap
    const end = g.update(1600, hand(0.5, 0.7, OPEN));
    expect(end).toContainEqual({ type: 'zoom-end' });
  });
  it('ends when the hand disappears', () => {
    const g = new GestureRecognizer();
    for (let t = 0; t <= 600; t += 50) g.update(t, hand(0.5, 0.7, ZOOM, 0.5));
    expect(g.update(700, null)).toEqual([]);
    expect(g.update(1000, null)).toEqual([{ type: 'zoom-end' }]);
  });
});

describe('menu (V sign)', () => {
  it('fires once after the hold, not before, and again only after the pose is released', () => {
    const g = new GestureRecognizer();
    const ev: ReturnType<GestureRecognizer['update']> = [];
    for (let t = 0; t < 550; t += 50) ev.push(...g.update(t, hand(0.5, 0.7, TWO)));
    expect(ev).toEqual([]);
    for (let t = 550; t < 2000; t += 50) ev.push(...g.update(t, hand(0.5, 0.7, TWO)));
    expect(ev).toEqual([{ type: 'menu' }]);
    g.update(2050, hand(0.5, 0.7, OPEN));
    const again: ReturnType<GestureRecognizer['update']> = [];
    for (let t = 2100; t < 2900; t += 50) again.push(...g.update(t, hand(0.5, 0.7, TWO)));
    expect(again).toEqual([{ type: 'menu' }]);
  });
  it('a V sign never swipes or zooms', () => {
    const g = new GestureRecognizer();
    const ev = [0.2, 0.4, 0.6, 0.8].flatMap((x, i) => g.update(i * 60, hand(x, 0.7, TWO)));
    expect(ev).toEqual([]);
  });
});
