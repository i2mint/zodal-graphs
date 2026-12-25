/**
 * The view transform of a pan-and-zoom surface, as pure functions: `{ k, x, y }` maps a graph
 * point `p` to the screen point `p * k + (x, y)`. Nothing here touches the DOM, so the gestures
 * and the fit can be tested in node and reused by a canvas renderer.
 */

export interface Transform {
  /** Scale. */
  k: number;
  /** Screen x of the graph origin. */
  x: number;
  /** Screen y of the graph origin. */
  y: number;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ZoomLimits {
  minZoom: number;
  maxZoom: number;
}

export const IDENTITY: Transform = { k: 1, x: 0, y: 0 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Whether a view can be drawn with it: once a coordinate is not a number, no pan or zoom makes it one again. */
export const isUsable = ({ k, x, y }: Transform): boolean => Number.isFinite(k) && k > 0 && Number.isFinite(x) && Number.isFinite(y);

/** Graph point under a screen point. */
export const toGraph = (t: Transform, sx: number, sy: number): { x: number; y: number } => ({ x: (sx - t.x) / t.k, y: (sy - t.y) / t.k });

/** Screen point of a graph point. */
export const toScreen = (t: Transform, gx: number, gy: number): { x: number; y: number } => ({ x: gx * t.k + t.x, y: gy * t.k + t.y });

/** Move the view by a screen delta. */
export const panBy = (t: Transform, dx: number, dy: number): Transform => ({ k: t.k, x: t.x + dx, y: t.y + dy });

/** Scale by `factor` keeping the graph point under the screen point `(sx, sy)` fixed (the wheel and the pinch). */
export function zoomAt(t: Transform, factor: number, sx: number, sy: number, limits: ZoomLimits): Transform {
  const k = clamp(t.k * factor, limits.minZoom, limits.maxZoom);
  const ratio = k / t.k;
  return { k, x: sx - (sx - t.x) * ratio, y: sy - (sy - t.y) * ratio };
}

/** The bounding box of points with a radius each, or `null` for none. */
export function boundsOf(points: Iterable<{ x: number; y: number; r?: number }>): Box | null {
  let box: Box | null = null;
  for (const { x, y, r = 0 } of points) {
    box = box
      ? { minX: Math.min(box.minX, x - r), minY: Math.min(box.minY, y - r), maxX: Math.max(box.maxX, x + r), maxY: Math.max(box.maxY, y + r) }
      : { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r };
  }
  return box;
}

/** The transform that shows `box` whole and centred in a `width` x `height` surface, inside `padding`; `IDENTITY` when there is no such transform (no box, or a number in it that is not finite). */
export function fitTransform(box: Box | null, width: number, height: number, padding: number, limits: ZoomLimits): Transform {
  if (!box || !(width > 0 && height > 0)) return IDENTITY;
  const w = Math.max(box.maxX - box.minX, 1);
  const h = Math.max(box.maxY - box.minY, 1);
  const k = clamp(Math.min((width - 2 * padding) / w, (height - 2 * padding) / h), limits.minZoom, limits.maxZoom);
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const t = { k, x: width / 2 - cx * k, y: height / 2 - cy * k };
  return isUsable(t) ? t : IDENTITY;
}
