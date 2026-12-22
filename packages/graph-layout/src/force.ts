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
const MIN_STEPS = 50;
/** Pairs looked at in all, about: what bounds the time (a few tenths of a second). */
const PAIR_BUDGET = 50_000_000;
/** The pull to the centre, against the repulsion of one node at the rest length. */
const GRAVITY = 1;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export const forceDirected: ForceEngine = (graph, { distance: k }) => {
  const n = graph.nodes.length;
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
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = x[i]! - x[j]!;
        const dy = y[i]! - y[j]!;
        const f = (k * k) / Math.max(dx * dx + dy * dy, k * k * 1e-4);
        fx[i]! += dx * f;
        fy[i]! += dy * f;
        fx[j]! -= dx * f;
        fy[j]! -= dy * f;
      }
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

const PUSH_PASSES = 60;
/** Overlaps smaller than this part of a box's side are rounding. */
const ROUNDING = 1e-6;

/**
 * Move boxes apart (in place) until none overlaps another: pushed along the shorter way out, and
 * if that does not settle, everything is spread out from the origin by the factor that is missing.
 */
export function separate(boxes: CentredBox[]): void {
  const widest = boxes.reduce((most, b) => Math.max(most, b.width), 0);
  /** Calls `visit` for each overlapping pair with the distances between centres and those needed. */
  const overlaps = (visit: (a: CentredBox, b: CentredBox, dx: number, dy: number, needX: number, needY: number) => void): void => {
    // Left to right, so the boxes too far right to touch end the inner loop.
    const sorted = [...boxes].sort((a, b) => a.x - b.x);
    const lefts = sorted.map((b) => b.x);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length && lefts[j]! - lefts[i]! < widest * 2; j++) {
        const a = sorted[i]!;
        const b = sorted[j]!;
        const needX = (a.width + b.width) / 2;
        const needY = (a.height + b.height) / 2;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) < needX * (1 - ROUNDING) && Math.abs(dy) < needY * (1 - ROUNDING)) visit(a, b, dx, dy, needX, needY);
      }
    }
  };
  for (let pass = 0; pass < PUSH_PASSES; pass++) {
    let moved = false;
    overlaps((a, b, dx, dy, needX, needY) => {
      moved = true;
      const byX = needX - Math.abs(dx);
      const byY = needY - Math.abs(dy);
      const axis = byX <= byY ? 'x' : 'y';
      const shift = ((axis === 'x' ? byX : byY) / 2) * ((axis === 'x' ? dx : dy) < 0 ? -1 : 1);
      a[axis] -= shift;
      b[axis] += shift;
    });
    if (!moved) return;
  }
  let factor = 1;
  overlaps((_a, _b, dx, dy, needX, needY) => {
    factor = Math.max(factor, Math.min(needX / Math.abs(dx), needY / Math.abs(dy)));
  });
  if (!Number.isFinite(factor)) return; // two centres in one place: the pushes above part them
  for (const box of boxes) {
    box.x *= factor;
    box.y *= factor;
  }
}
