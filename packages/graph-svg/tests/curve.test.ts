import type { CanonicalGraph } from '@zodal/graph-core';
import { describe, expect, it } from 'vitest';
import { distanceToCourse } from '../src/curve.js';
import { buildScene, edgePoints, hitTest, type Scene, type SceneOptions } from '../src/headless.js';

type Pair = [source: string, target: string];

/** Two nodes 200 apart on a line (and `c` below), joined by the edges given; ids are e0, e1, ... */
function scene(pairs: Pair[], options: SceneOptions = {}, b = { x: 200, y: 0 }): Scene {
  const nodes = ['a', 'b', 'c'].map((id) => ({ id, kind: 'entity' }));
  const edges = pairs.map(([source, target], i) => ({ id: `e${i}`, source, target }));
  const graph = { directed: true, multigraph: true, graph: {}, nodes, edges } as unknown as CanonicalGraph;
  return buildScene(graph, { positions: { a: { x: 0, y: 0 }, b, c: { x: 0, y: 300 } }, ...options });
}
const middle = (s: Scene, i: number) => { const points = edgePoints(s.edges[i]!); return points[(points.length - 1) / 2]!; };
const round = (n: number): number => Math.round(n) + 0;

describe('edges between the same two nodes', () => {
  it('are spread evenly around the straight line, whatever their direction', () => {
    const s = scene([['a', 'b'], ['b', 'a'], ['a', 'b']]);
    expect([0, 1, 2].map((i) => s.edges[i]!.bend.length)).toEqual([1, 0, 1]); // the middle one of three stays straight
    const two = scene([['a', 'b'], ['b', 'a']]);
    expect([middle(two, 0), middle(two, 1)].map((p) => [round(p.x), round(p.y)])).toEqual([[100, 9], [100, -9]]);
    const four = scene([['a', 'b'], ['b', 'a'], ['b', 'a'], ['a', 'b']]);
    expect([0, 1, 2, 3].map((i) => round(middle(four, i).y))).toEqual([27, 9, -9, -27]);
  });

  it('start and end on the rims of their own nodes', () => {
    for (const e of scene([['a', 'b'], ['b', 'a'], ['a', 'b'], ['b', 'a']]).edges) {
      const [from, to] = e.source === 'a' ? [0, 200] : [200, 0];
      expect(Math.hypot(e.x1 - from, e.y1)).toBeCloseTo(14);
      expect(Math.hypot(e.x2 - to, e.y2)).toBeCloseTo(14);
    }
  });

  it('are each found by a tap on them, and are all in the bounds', () => {
    const s = scene([['a', 'b'], ['b', 'a'], ['a', 'b'], ['a', 'c'], ['c', 'c']]);
    s.edges.forEach((e, i) => {
      const points = edgePoints(e);
      const p = points.length > 2 ? middle(s, i) : { x: (e.x1 + e.x2) / 2, y: (e.y1 + e.y2) / 2 };
      expect(hitTest(s, p.x, p.y, 2)).toEqual({ kind: 'edge', id: e.id });
      for (const q of points) {
        expect(q.x).toBeGreaterThanOrEqual(s.bounds!.minX);
        expect(q.x).toBeLessThanOrEqual(s.bounds!.maxX);
        expect(q.y).toBeGreaterThanOrEqual(s.bounds!.minY);
        expect(q.y).toBeLessThanOrEqual(s.bounds!.maxY);
      }
    });
  });

  it('keep a bundle of many edges no wider than the nodes are apart, and edgeGap 0 puts them on one line', () => {
    const many = scene(Array.from({ length: 40 }, (): Pair => ['a', 'b']));
    const ys = many.edges.map((_, i) => middle(many, i).y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(200);
    expect(new Set(ys.map((y) => y.toFixed(2))).size).toBe(40);
    expect(scene([['a', 'b'], ['a', 'b']], { edgeGap: 0 }).edges.every((e) => e.bend.length === 0)).toBe(true);
  });

  it('arrive from outside the node, square to its rim, whatever the sizes and however near', () => {
    for (const [ra, rb, d] of [[100, 14, 135], [40, 14, 60], [100, 100, 201], [14, 14, 30], [5, 80, 400]] as const) {
      const radius: Record<string, number> = { a: ra, b: rb };
      const s = scene(Array.from({ length: 6 }, (_, i): Pair => (i % 2 ? ['a', 'b'] : ['b', 'a'])), { nodeStyle: (n) => ({ r: radius[String(n.id)] ?? 14 }) }, { x: d, y: 0 });
      s.edges.forEach((e, i) => {
        const centre = e.target === 'a' ? 0 : d;
        const via = e.bend[0]!;
        // the last stretch runs along the radius, inwards
        const cross = (e.x2 - centre) * (via.y - e.y2) - e.y2 * (via.x - e.x2);
        const dot = (e.x2 - centre) * (via.x - e.x2) + e.y2 * (via.y - e.y2);
        expect(cross).toBeCloseTo(0, 4);
        expect(dot).toBeGreaterThan(0);
        expect(Math.abs(middle(s, i).y)).toBeCloseTo(Math.abs(i - 2.5) * Math.min(18, d / 6), 2);
      });
    }
  });

  it('are followed closely enough to be tapped where they are, however long the bow', () => {
    const s = scene(Array.from({ length: 100 }, (): Pair => ['a', 'b']), {}, { x: 2000, y: 0 });
    const e = s.edges[0]!;
    const [via] = e.bend;
    for (let t = 0.02; t < 0.99; t += 0.0137) {
      const on = (from: number, by: number, to: number): number => (1 - t) ** 2 * from + 2 * t * (1 - t) * by + t ** 2 * to;
      expect(hitTest(s, on(e.x1, via!.x, e.x2), on(e.y1, via!.y, e.y2), 0)).toEqual({ kind: 'edge', id: 'e0' });
    }
  });

  it('take a gap that is no use as none, or as the default', () => {
    expect(scene([['a', 'a'], ['a', 'a']], { edgeGap: -18 }).edges.map((e) => e.bend)).toEqual(scene([['a', 'a'], ['a', 'a']], { edgeGap: 0 }).edges.map((e) => e.bend));
    expect(scene([['a', 'b'], ['a', 'b']], { edgeGap: NaN }).edges).toEqual(scene([['a', 'b'], ['a', 'b']]).edges);
  });

  it('draw nothing that is not a number when the nodes touch or share a place', () => {
    for (const b of [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 29, y: 0 }]) {
      const s = scene([['a', 'b'], ['b', 'a'], ['a', 'b']], {}, b);
      for (const p of s.edges.flatMap(edgePoints)) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
  });
});

describe('an edge from a node to itself', () => {
  it('is a loop at the upper right of the node, and a second one reaches further', () => {
    const s = scene([['a', 'a'], ['a', 'a']]);
    const reach = (i: number): number => Math.max(...edgePoints(s.edges[i]!).map((p) => Math.hypot(p.x, p.y)));
    const tip = middle(s, 0);
    expect(s.edges.map((e) => e.bend.length)).toEqual([2, 2]);
    expect(tip.x).toBeGreaterThan(0);
    expect(tip.y).toBeCloseTo(-tip.x);
    expect(reach(0)).toBeGreaterThan(14 + 10);
    expect(reach(1)).toBeCloseTo(reach(0) + 18);
    for (const e of s.edges) for (const [x, y] of [[e.x1, e.y1], [e.x2, e.y2]] as const) expect(Math.hypot(x, y)).toBeCloseTo(14);
  });
});

describe('the quick rejection before a curve is followed', () => {
  it('never turns away a point on the curve', () => {
    const s = scene([['a', 'b'], ['b', 'a'], ['a', 'b'], ['b', 'a'], ['c', 'c']]);
    // a cubic course that reaches as far from its chord as its control points allow
    const cubic = { x1: 0, y1: 0, x2: 100, y2: 0, bend: [{ x: 0, y: 100 }, { x: 100, y: 100 }] };
    for (const e of [...s.edges, cubic]) for (const p of edgePoints(e)) expect(distanceToCourse(e, p.x, p.y, 0.1)).toBeLessThan(0.1);
  });

  it('still finds the nearer of two edges in reach, when it comes after the other', () => {
    const s = scene([['a', 'b'], ['a', 'b']]);
    const p = middle(s, 1);
    expect(hitTest(s, p.x, p.y, 40)).toEqual({ kind: 'edge', id: 'e1' });
  });
});
