/** Pure hand-gesture logic: landmarks in → "swipe" / "zoom" events out. No camera, no DOM (unit-testable). */

export interface Pt {
  x: number;
  y: number;
}
/** 21 MediaPipe hand landmarks, normalised 0..1 in the *mirrored* (selfie) image: +x = the user's right. */
export type Hand = readonly Pt[];

export type GestureEvent =
  | { type: 'swipe'; dir: 'left' | 'right' }
  | { type: 'zoom'; factor: number; focal: Pt } // factor = multiplier relative to the zoom when the pinch pose began
  | { type: 'zoom-end' }
  | { type: 'menu' }; // two fingers (V sign) held: show/hide the reader toolbars

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

const WRIST = 0;
const TIPS = { index: 8, middle: 12, ring: 16, pinky: 20 } as const;
const PIPS = { index: 6, middle: 10, ring: 14, pinky: 18 } as const;

/** A finger counts as extended when its tip is clearly farther from the wrist than its middle joint. */
function extended(h: Hand, f: keyof typeof TIPS): boolean {
  return dist(h[TIPS[f]], h[WRIST]) > dist(h[PIPS[f]], h[WRIST]) * 1.12;
}

/** Wrist→middle-knuckle length: the unit that makes every measurement independent of how far the hand is. */
export function palmSize(h: Hand): number {
  return Math.max(1e-6, dist(h[WRIST], h[9]));
}

export function palmCenter(h: Hand): Pt {
  const ids = [0, 5, 9, 13, 17];
  return { x: ids.reduce((s, i) => s + h[i].x, 0) / ids.length, y: ids.reduce((s, i) => s + h[i].y, 0) / ids.length };
}

export type Pose = 'open' | 'pinch' | 'two' | 'other';

/** open = four fingers up (swipe pose); pinch = thumb+index free, middle/ring/pinky curled (zoom pose). */
export function poseOf(h: Hand): Pose {
  const idx = extended(h, 'index');
  const mid = extended(h, 'middle');
  const ring = extended(h, 'ring');
  const pinky = extended(h, 'pinky');
  if (idx && mid && ring && pinky) return 'open';
  if (idx && mid && !ring && !pinky) return 'two';
  if (idx && !mid && !ring && !pinky) return 'pinch';
  return 'other';
}

/** Thumb-tip ↔ index-tip distance in palm units. */
export function pinchDistance(h: Hand): number {
  return dist(h[4], h[8]) / palmSize(h);
}

export interface GestureOptions {
  /** Horizontal travel (fraction of the frame width) for a swipe. */
  swipeDistance: number;
  /** Window in which that travel must happen. */
  swipeWindowMs: number;
  /** Minimum time between two swipes (the hand has to come back, which is not a swipe). */
  cooldownMs: number;
  /** The zoom pose must be held this long before zooming starts (avoids accidents). */
  zoomArmMs: number;
  /** How long the two-finger (V) pose is held to show/hide the toolbars. */
  menuHoldMs: number;
  /** Frames without a hand before an active zoom ends. */
  lostMs: number;
}

export const DEFAULTS: GestureOptions = {
  swipeDistance: 0.22,
  swipeWindowMs: 450,
  cooldownMs: 700,
  zoomArmMs: 250,
  menuHoldMs: 600,
  lostMs: 300,
};

interface Sample {
  t: number;
  p: Pt;
}

export class GestureRecognizer {
  private readonly opt: GestureOptions;
  private trail: Sample[] = [];
  private lastSwipe = -Infinity;
  private armedSince = -1;
  private twoSince = -1;
  private menuFired = false;
  private zoomBase = 0;
  private zoomActive = false;
  private lastSeen = -Infinity;
  private smooth = 1;

  constructor(opt: Partial<GestureOptions> = {}) {
    this.opt = { ...DEFAULTS, ...opt };
  }

  /** Feed one frame. hand = null when nothing was detected. Returns the events it produced (usually none). */
  update(t: number, hand: Hand | null): GestureEvent[] {
    const out: GestureEvent[] = [];
    if (!hand) {
      this.trail = [];
      this.armedSince = -1;
      this.twoSince = -1;
      this.menuFired = false;
      if (this.zoomActive && t - this.lastSeen > this.opt.lostMs) this.endZoom(out);
      return out;
    }
    this.lastSeen = t;
    const pose = poseOf(hand);

    if (pose === 'pinch') {
      this.trail = [];
      if (this.armedSince < 0) this.armedSince = t;
      const d = pinchDistance(hand);
      if (!this.zoomActive && t - this.armedSince >= this.opt.zoomArmMs) {
        this.zoomActive = true;
        this.zoomBase = Math.max(0.05, d);
        this.smooth = 1;
      }
      if (this.zoomActive) {
        const raw = d / this.zoomBase;
        this.smooth += (raw - this.smooth) * 0.4; // damp camera jitter
        out.push({
          type: 'zoom',
          factor: this.smooth,
          focal: { x: (hand[4].x + hand[8].x) / 2, y: (hand[4].y + hand[8].y) / 2 },
        });
      }
      return out;
    }

    this.armedSince = -1;
    if (this.zoomActive) this.endZoom(out);

    if (pose === 'two') {
      this.trail = [];
      if (this.twoSince < 0) this.twoSince = t;
      if (!this.menuFired && t - this.twoSince >= this.opt.menuHoldMs) {
        this.menuFired = true; // once per hold: drop the pose and raise it again for another toggle
        out.push({ type: 'menu' });
      }
      return out;
    }
    this.twoSince = -1;
    this.menuFired = false;

    if (pose === 'open') {
      const c = palmCenter(hand);
      this.trail.push({ t, p: c });
      while (this.trail.length && t - this.trail[0].t > this.opt.swipeWindowMs) this.trail.shift();
      if (t - this.lastSwipe >= this.opt.cooldownMs && this.trail.length >= 3) {
        const a = this.trail[0].p;
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        if (Math.abs(dx) >= this.opt.swipeDistance && Math.abs(dy) < Math.abs(dx) * 0.6) {
          this.lastSwipe = t;
          this.trail = [];
          out.push({ type: 'swipe', dir: dx > 0 ? 'right' : 'left' });
        }
      }
    } else {
      this.trail = [];
    }
    return out;
  }

  reset(): void {
    this.trail = [];
    this.armedSince = -1;
    this.twoSince = -1;
    this.menuFired = false;
    this.zoomActive = false;
  }

  private endZoom(out: GestureEvent[]): void {
    this.zoomActive = false;
    out.push({ type: 'zoom-end' });
  }
}
