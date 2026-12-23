/**
 * The built-in force-directed layout, and the box separation the grouped layout shares with it.
 *
 * Fruchterman–Reingold: every pair of nodes repels, every edge pulls its ends to the rest length,
 * and a pull to the centre keeps separate components near each other. It starts from a spiral in
 * declaration order and uses no randomness, so the same graph always gets the same layout. Every
 * pair is looked at on every step: made for hundreds of nodes, up to about two thousand. For more,
 * inject an engine (`LayoutOptions.force`).
 */

import type { CanonicalGraph } from '@zodal/graph-core';
import type { Position, Positions } from './layout.js';

/** Places a graph's nodes by forces; `distance` is the rest length of an edge. Return a position for every node. */
export type ForceEngine = (graph: CanonicalGraph, options: { distance: number }) => Positions;

const MAX_STEPS = 300;
const MIN_STEPS = 20;
/** Pairs looked at in all, about: a few tenths of a second. From about 2,200 nodes on, `MIN_STEPS` asks for more. */
const PAIR_BUDGET = 50_000_000;
/** The pull to the centre, against the repulsion of one node at the rest length. */
const GRAVITY = 1;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export const forceDirected: ForceEngine = (graph, { distance: k }) => {
  const n = graph.nodes.length;
  if (!(k > 0)) return Object.fromEntries(graph.nodes.map((node) => [node.id, { x: 0, y: 0 }])); // no room asked for
  const at = new Map(graph.nodes.map((node, i) => [node.id, i]));
  const ends = graph.edges
    .map((e) => [at.get(e.source), at.get(e.target)])
    .filter((e): e is [number, number] => e[0] !== undefined && e[1] !== undefined && e[0] !== e[1]);
  const x = Float64Array.from({ length: n }, (_, i) => k * Math.sqrt(i) * Math.cos(i * GOLDEN_ANGLE));
  const y = Float64Array.from({ length: n }, (_, i) => k * Math.sqrt(i) * Math.sin(i * GOLDEN_ANGLE));
  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  const steps = Math.min(MAX_STEPS, Math.max(MIN_STEPS, Math.round((2 * PAIR_BUDGET) / (n * n || 1))));
  for (let step = 0; step < steps; step++) {
    for (let i = 0; i < n; i++) {
      fx[i] = -GRAVITY * x[i]!;
      fy[i] = -GRAVITY * y[i]!;
    }
    // Nearly all of the time goes here: what belongs to `i` stays out of the arrays, for half of it.
    const nearest = k * k * 1e-4;
    for (let i = 0; i < n; i++) {
      const xi = x[i]!;
      const yi = y[i]!;
      let fxi = fx[i]!;
      let fyi = fy[i]!;
      for (let j = i + 1; j < n; j++) {
        const dx = xi - x[j]!;
        const dy = yi - y[j]!;
        const square = dx * dx + dy * dy;
        const f = (k * k) / (square > nearest ? square : nearest);
        const px = dx * f;
        const py = dy * f;
        fxi += px;
        fyi += py;
        fx[j]! -= px;
        fy[j]! -= py;
      }
      fx[i] = fxi;
      fy[i] = fyi;
    }
    for (const [a, b] of ends) {
      const dx = x[a]! - x[b]!;
      const dy = y[a]! - y[b]!;
      const f = Math.hypot(dx, dy) / k;
      fx[a]! -= dx * f;
      fy[a]! -= dy * f;
      fx[b]! += dx * f;
      fy[b]! += dy * f;
    }
    // The longest move allowed shrinks to nothing, so the layout settles.
    const most = k * Math.max(1, Math.sqrt(n) / 10) * (1 - step / steps);
    for (let i = 0; i < n; i++) {
      const length = Math.hypot(fx[i]!, fy[i]!) || 1;
      const move = Math.min(length, most) / length;
      x[i]! += fx[i]! * move;
      y[i]! += fy[i]! * move;
    }
  }
  return Object.fromEntries(graph.nodes.map((node, i) => [node.id, { x: x[i]!, y: y[i]! }]));
};

/** A box by its centre. */
export interface CentredBox extends Position {
  width: number;
  height: number;
}

/** Rounds of pushing before everything is spread out a little, and by how much. */
const PUSH_PASSES = 12;
const SPREAD = 1.08;
/** Spreads before giving up on pushing (a factor of about 2,000). */
const MAX_SPREADS = 100;
/** A box with more than this times the area of all the others together is stepped around, not spread from. */
const DOMINANT = 1;
/** The most boxes beside such a one for stepping around it. */
const FEW = 12;
/** The part of the area the boxes may fill when pushing starts: fuller than this, pushing gets nowhere. */
const FILL = 0.5;
/** How far apart, in parts of a box's side, boxes in one place start. */
const NUDGE = 1e-3;
/** Overlaps smaller than this part of a box's side are rounding. */
const ROUNDING = 1e-6;

/**
 * Move boxes apart (in place) until none overlaps another. Each overlapping pair is pushed along the
 * shorter way out; whenever that does not settle, everything is spread out from the origin a little
 * and pushed again, so the result is hardly larger than the boxes need. Boxes in a crowd are spread
 * out first, by the area they are short of, and never by more than clears every overlap at once.
 */
export function separate(boxes: CentredBox[]): void {
  const spread = (factor: number): void => {
    for (const box of boxes) {
      box.x *= factor;
      box.y *= factor;
    }
  };
  /** Push every overlapping pair apart once, or hand each to `seen` instead (`true` ends the search); how many there were. */
  const push = (seen?: (byX: number, byY: number, dx: number, dy: number) => boolean): number => {
    let pairs = 0;
    // Left to right by left side: the first box that starts beyond a box's right side ends its search.
    const row = boxes.map((box) => ({ box, left: box.x - box.width / 2 })).sort((a, b) => a.left - b.left);
    for (let i = 0; i < row.length; i++) {
      const a = row[i]!.box;
      const right = row[i]!.left + a.width;
      for (let j = i + 1; j < row.length && row[j]!.left < right; j++) {
        const b = row[j]!.box;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const byX = (a.width + b.width) / 2 - Math.abs(dx);
        const byY = (a.height + b.height) / 2 - Math.abs(dy);
        if (byX <= ROUNDING * (a.width + b.width) || byY <= ROUNDING * (a.height + b.height)) continue;
        pairs++;
        if (seen) {
          if (seen(byX, byY, Math.abs(dx), Math.abs(dy))) return pairs;
          continue;
        }
        // The smaller box gives way more: a big group does not move for a single node.
        const areas = a.width * a.height + b.width * b.height;
        const share = areas > 0 ? (b.width * b.height) / areas : 0.5; // two boxes with no area give way alike
        const axis = byX <= byY ? 'x' : 'y';
        const shift = (axis === 'x' ? byX : byY) * ((axis === 'x' ? dx : dy) < 0 ? -1 : 1);
        a[axis] -= shift * share;
        b[axis] += shift * (1 - share);
      }
    }
    return pairs;
  };
  if (push(() => true) === 0) return;
  // Boxes in one place would only be pushed into a line: a hair apart on a spiral, they fill a disc.
  boxes.forEach((box, i) => {
    box.x += NUDGE * box.width * Math.sqrt(i) * Math.cos(i * GOLDEN_ANGLE);
    box.y += NUDGE * box.height * Math.sqrt(i) * Math.sin(i * GOLDEN_ANGLE);
  });
  const sum = (of: (box: CentredBox) => number): number => boxes.reduce((total, box) => total + of(box), 0);
  const area = (b: CentredBox): number => b.width * b.height;
  // A few boxes and one bigger than all the others together: what sits near its centre is moved out to its rim.
  // Spreading everything until it is out would move apart, as far, the small boxes that are nearly in one place.
  // Many small boxes do not fit round a rim: they are spread like any crowd.
  const big = boxes.reduce((most, b) => (area(b) > area(most) ? b : most));
  const dominated = boxes.length - 1 <= FEW && area(big) > DOMINANT * (sum(area) - area(big));
  if (dominated) for (const b of boxes) if (b !== big) toRim(b, big);
  const xs = extent(boxes.map((b) => b.x));
  const ys = extent(boxes.map((b) => b.y));
  const crowded = dominated ? 1 : spreadFor(sum(area) / FILL, xs.max - xs.min, ys.max - ys.min, sum((b) => b.width) / boxes.length, sum((b) => b.height) / boxes.length);
  if (crowded > 1) {
    let clearing = 1; // the least spread that leaves no overlap; not needed beyond `crowded`
    push((byX, byY, dx, dy) => {
      clearing = Math.max(clearing, Math.min((dx + byX) / dx, (dy + byY) / dy));
      return clearing >= crowded;
    });
    spread(Math.min(clearing, crowded));
  }
  for (let round = 0; round < MAX_SPREADS; round++) {
    for (let pass = 0; pass < PUSH_PASSES; pass++) if (push() === 0) return;
    spread(SPREAD);
  }
}

/** Move a box whose centre is in the middle half of a big one straight out, until it is just clear of it. */
function toRim(box: CentredBox, big: CentredBox): void {
  const dx = box.x - big.x;
  const dy = box.y - big.y;
  if (Math.abs(dx) >= big.width / 4 || Math.abs(dy) >= big.height / 4) return;
  const out = Math.min((big.width + box.width) / 2 / Math.abs(dx), (big.height + box.height) / 2 / Math.abs(dy));
  if (!Number.isFinite(out)) return; // on the very centre: no way out is better than another, pushing decides
  box.x = big.x + dx * out;
  box.y = big.y + dy * out;
}

/** The factor by which centres spanning `x` by `y` must spread for boxes of `width` by `height` around them to cover `area`. */
function spreadFor(area: number, x: number, y: number, width: number, height: number): number {
  const [a, b, c] = [x * y, x * height + y * width, width * height - area]; // (x f + width)(y f + height) = area
  if (c >= 0 || b <= 0) return 1;
  return (-2 * c) / (b + Math.sqrt(b * b - 4 * a * c));
}

/** The least and the greatest of some numbers (a spread into `Math.min` overflows the stack on a large graph). */
export function extent(values: readonly number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}
