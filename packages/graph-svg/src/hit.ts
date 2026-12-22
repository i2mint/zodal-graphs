/** Which element is under a graph point: the node the point is inside (the topmost), else the nearest node rim or edge within the reach, else a group, else nothing. Pure. */

import { edgePoints } from './curve.js';
import type { Scene, SceneEdge } from './scene.js';

export type Hit = { kind: 'node'; id: string } | { kind: 'edge'; id: string } | { kind: 'group'; id: string } | null;

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distanceToEdge(px: number, py: number, edge: SceneEdge): number {
  const points = edgePoints(edge);
  return Math.min(...points.slice(1).map((p, i) => distanceToSegment(px, py, points[i]!.x, points[i]!.y, p.x, p.y)));
}

/** `slop` is the extra reach in graph units (a finger is wider than a mouse pointer: pass `touchRadius / k`). */
export function hitTest(scene: Scene, gx: number, gy: number, slop = 0): Hit {
  // a node the point is inside (the topmost), else the nearest rim within the finger's reach
  let near: { id: string; gap: number } | null = null;
  for (let i = scene.nodes.length - 1; i >= 0; i--) {
    const n = scene.nodes[i]!;
    const gap = Math.hypot(gx - n.x, gy - n.y) - n.r;
    if (gap <= 0) return { kind: 'node', id: n.id };
    if (gap <= slop && (!near || gap < near.gap)) near = { id: n.id, gap };
  }
  if (near) return { kind: 'node', id: near.id };
  let best: { id: string; d: number } | null = null;
  for (const e of scene.edges) {
    const d = distanceToEdge(gx, gy, e);
    if (d <= e.width / 2 + slop && (!best || d < best.d)) best = { id: e.id, d };
  }
  if (best) return { kind: 'edge', id: best.id };
  for (let i = scene.groups.length - 1; i >= 0; i--) {
    const g = scene.groups[i]!;
    if (gx >= g.box.minX && gx <= g.box.maxX && gy >= g.box.minY && gy <= g.box.maxY) return { kind: 'group', id: g.name };
  }
  return null;
}
