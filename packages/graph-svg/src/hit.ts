/** Which element is under a graph point: the node the point is inside (the topmost), else the nearest node rim or edge within the reach, else a group, else nothing. Pure. */

import { distanceToCourse } from './curve.js';
import type { Scene } from './scene.js';

export type Hit = { kind: 'node'; id: string } | { kind: 'edge'; id: string } | { kind: 'group'; id: string } | null;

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
    // only an edge nearer than the nearest so far matters, which is what lets most curves go unfollowed
    const d = distanceToCourse(e, gx, gy, best ? Math.min(best.d, e.width / 2 + slop) : e.width / 2 + slop);
    if (d < Infinity && (!best || d < best.d)) best = { id: e.id, d };
  }
  if (best) return { kind: 'edge', id: best.id };
  for (let i = scene.groups.length - 1; i >= 0; i--) {
    const g = scene.groups[i]!;
    if (gx >= g.box.minX && gx <= g.box.maxX && gy >= g.box.minY && gy <= g.box.maxY) return { kind: 'group', id: g.name };
  }
  return null;
}
