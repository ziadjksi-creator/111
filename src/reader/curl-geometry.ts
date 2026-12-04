/** Pure geometry for the corner page-curl. The page is a W x H rectangle, the curl starts at its bottom-right corner C. */
export interface Pt {
  x: number;
  y: number;
}

export interface Curl {
  /** Where the dragged corner currently is. */
  p: Pt;
  /** A point on the fold line (midpoint of C and P). */
  m: Pt;
  /** Unit normal of the fold line, pointing from the corner C toward P (i.e. toward the spine side). */
  n: Pt;
  /** Corner-to-finger distance; ~0 means nothing is lifted. */
  len: number;
}

export const FULL_TURN = 1.2; // P travels to x = W - 2.2W.. ensures the fold leaves the page at progress 1

/**
 * progress 0 = flat, 1 = fully turned. `lift` (px, >= 0) raises the dragged corner above the bottom edge
 * so the page peels diagonally from the bottom corner upward instead of folding along a vertical line.
 */
export function curlAt(W: number, H: number, progress: number, lift = 0): Curl {
  const p01 = Math.min(1, Math.max(0, progress));
  const diag = H * 0.28 * Math.sin(Math.PI * p01) + Math.max(0, lift) * Math.sin(Math.PI * p01);
  const py = Math.max(H * 0.3, H - diag);
  const px = W - (1 + FULL_TURN) * W * p01;
  const dx = px - W;
  const dy = py - H;
  const len = Math.hypot(dx, dy);
  const n = len > 1e-6 ? { x: dx / len, y: dy / len } : { x: -1, y: 0 };
  return { p: { x: px, y: py }, m: { x: W + dx / 2, y: H + dy / 2 }, n, len };
}

/**
 * Signed distance of a point from the fold. > 0: the flat part that stays on the page (spine side).
 * < 0: the corner region that is lifted, folded over and shown as the flap on the other side.
 */
export function sideOf(c: Curl, x: number, y: number): number {
  return (x - c.m.x) * c.n.x + (y - c.m.y) * c.n.y;
}

/** Reflection across the fold line as a canvas transform [a, b, c, d, e, f]. */
export function reflection(c: Curl): [number, number, number, number, number, number] {
  const { x: nx, y: ny } = c.n;
  const k = 2 * (c.m.x * nx + c.m.y * ny);
  return [1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, k * nx, k * ny];
}

export function applyTransform(t: ReadonlyArray<number>, x: number, y: number): Pt {
  return { x: t[0] * x + t[2] * y + t[4], y: t[1] * x + t[3] * y + t[5] };
}

/** The flat half-plane (sideOf > 0) as a big quad; clip to it, the canvas bounds do the rest. */
export function flatSideQuad(c: Curl, reach = 6000): Pt[] {
  const tx = -c.n.y;
  const ty = c.n.x;
  const a = { x: c.m.x + tx * reach, y: c.m.y + ty * reach };
  const b = { x: c.m.x - tx * reach, y: c.m.y - ty * reach };
  return [a, b, { x: b.x + c.n.x * reach, y: b.y + c.n.y * reach }, { x: a.x + c.n.x * reach, y: a.y + c.n.y * reach }];
}

/** Progress from a horizontal drag of `dx` px toward the spine (positive = toward turning the page). */
export function progressFromDrag(towardSpinePx: number, W: number): number {
  return Math.min(1, Math.max(0, towardSpinePx / (W * ((1 + FULL_TURN) / 2))));
}

export function shouldComplete(progress: number, velocityPxPerMs: number): boolean {
  if (velocityPxPerMs > 0.45) return true;
  if (velocityPxPerMs < -0.45) return false;
  return progress > 0.3;
}
