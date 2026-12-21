/**
 * Pan, pinch-zoom, wheel-zoom and tap on one element, with pointer events (a mouse, a pen and a
 * finger are one code path). One pointer down and dragged pans; two pointers pinch (the distance
 * between them scales, their midpoint pans); a pointer released near where it went down, soon
 * after, is a tap. Stateless apart from the live pointers: the transform lives with the caller,
 * which gives `get` and `set`.
 */

import { panBy, zoomAt, type Transform, type ZoomLimits } from './transform.js';

export interface GestureOptions extends ZoomLimits {
  get: () => Transform;
  set: (t: Transform) => void;
  /** A tap, at screen coordinates relative to the element. */
  onTap?: (sx: number, sy: number, event: Event) => void;
  /** The pointer passing over, with no button down (a mouse only). */
  onHover?: (sx: number, sy: number, event: Event) => void;
  /** Largest movement in px that is still a tap. */
  tapSlop: number;
  /** Longest press in ms that is still a tap. */
  tapMs: number;
  /** Wheel sensitivity: the zoom factor is `exp(-deltaY * wheelSpeed)`. */
  wheelSpeed: number;
  /** Where a drag that starts on an interactive element should not pan: a predicate over the event target. */
  ignore?: (target: EventTarget | null) => boolean;
  now?: () => number;
}

interface Pointer {
  x: number;
  y: number;
}

type PointerLike = Event & { pointerId?: number; clientX: number; clientY: number; button?: number; pointerType?: string; deltaY?: number };

/** Attach the gestures to `el`; returns the function that detaches them. */
export function attachGestures(el: Element, options: GestureOptions): () => void {
  const pointers = new Map<number, Pointer>();
  const now = options.now ?? (() => Date.now());
  let pressedAt = 0;
  let travelled = 0;
  let wasPinch = false;
  let origin: Pointer = { x: 0, y: 0 }; // where the single pointer went down

  const local = (e: PointerLike): Pointer => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const spread = (): { cx: number; cy: number; d: number } => {
    const [a, b] = [...pointers.values()] as [Pointer, Pointer];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  const down = (event: Event): void => {
    const e = event as PointerLike;
    if (e.button !== undefined && e.button !== 0) return;
    if (options.ignore?.(e.target)) return;
    const id = e.pointerId ?? 0;
    pointers.set(id, local(e));
    if (pointers.size === 1) origin = local(e);
    (el as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture?.(id);
    if (pointers.size === 1) {
      pressedAt = now();
      travelled = 0;
      wasPinch = false;
    } else wasPinch = true;
  };

  const move = (event: Event): void => {
    const e = event as PointerLike;
    const id = e.pointerId ?? 0;
    const prev = pointers.get(id);
    const here = local(e);
    if (!prev) {
      if (e.pointerType === 'mouse' || e.pointerType === undefined) options.onHover?.(here.x, here.y, event);
      return;
    }
    if (pointers.size >= 2) {
      const before = spread();
      pointers.set(id, here);
      const after = spread();
      let t = panBy(options.get(), after.cx - before.cx, after.cy - before.cy);
      if (before.d > 0 && after.d > 0) t = zoomAt(t, after.d / before.d, after.cx, after.cy, options);
      options.set(t);
      return;
    }
    const before = travelled;
    travelled += Math.hypot(here.x - prev.x, here.y - prev.y);
    pointers.set(id, here);
    if (travelled > options.tapSlop) {
      // the first move past the slop carries what the slop held back, so the content stays under the finger
      const [dx, dy] = before <= options.tapSlop ? [here.x - origin.x, here.y - origin.y] : [here.x - prev.x, here.y - prev.y];
      options.set(panBy(options.get(), dx, dy));
    }
  };

  const up = (event: Event): void => {
    const e = event as PointerLike;
    const id = e.pointerId ?? 0;
    if (!pointers.has(id)) return;
    const here = local(e);
    const last = pointers.size === 1;
    pointers.delete(id);
    if (pointers.size === 1) {
      // a pinch ended with one finger left: it pans from where it is, at once (and `wasPinch` keeps it from being a tap)
      origin = [...pointers.values()][0]!;
      travelled = options.tapSlop + 1;
    }
    (el as Element & { releasePointerCapture?: (id: number) => void }).releasePointerCapture?.(id);
    if (last && !wasPinch && event.type !== 'pointercancel' && event.type !== 'lostpointercapture' && travelled <= options.tapSlop && now() - pressedAt <= options.tapMs) {
      options.onTap?.(here.x, here.y, event);
    }
  };

  const wheel = (event: Event): void => {
    const e = event as PointerLike & { deltaMode?: number; ctrlKey?: boolean };
    event.preventDefault?.();
    const here = local(e);
    // lines and pages count for more than pixels; a trackpad pinch (a wheel with ctrl) sends small deltas, so it counts for more too
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 500 : 1;
    const boost = e.ctrlKey ? 10 : 1;
    const exponent = Math.max(-0.5, Math.min(0.5, -(e.deltaY ?? 0) * unit * boost * options.wheelSpeed)); // one event never zooms more than about 1.65x
    options.set(zoomAt(options.get(), Math.exp(exponent), here.x, here.y, options));
  };

  const listeners: Array<[string, (e: Event) => void, AddEventListenerOptions?]> = [
    ['pointerdown', down],
    ['pointermove', move],
    ['pointerup', up],
    ['pointercancel', up],
    ['lostpointercapture', up], // a lost release must not leave a ghost pointer that turns every later touch into a pinch
    ['wheel', wheel, { passive: false }],
  ];
  for (const [type, fn, opts] of listeners) el.addEventListener(type, fn, opts);
  return () => {
    for (const [type, fn, opts] of listeners) el.removeEventListener(type, fn, opts);
    pointers.clear();
  };
}
