/**
 * Tests for the layout engine (issue #25): layered-by-rank, force, groups, radial/ego, swimlane, circular,
 * preset, and applyLayout round-trip. Positions are renderer-agnostic id→{x,y} maps.
 */

import { describe, it, expect } from 'vitest';
import type { CanonicalGraph } from '@zodal/graph-core';
import { nodeId, edgeId } from '@zodal/graph-core';
import { layout, applyLayout } from '../src/index.js';
import { separate, type CentredBox } from '../src/force.js';

// a→b→d→e, a→c→d  (diamond DAG) + isolated x
const n = (id: string, type?: string) => ({ id: nodeId(id), kind: 'entity' as const, type });
const e = (id: string, s: string, t: string) => ({ id: edgeId(id), source: nodeId(s), target: nodeId(t) });
const dag = (): CanonicalGraph => ({
  directed: true,
  multigraph: false,
  nodes: [n('a', 'A'), n('b', 'B'), n('c', 'B'), n('d', 'A'), n('e', 'B')],
  edges: [e('a-b', 'a', 'b'), e('a-c', 'a', 'c'), e('b-d', 'b', 'd'), e('c-d', 'c', 'd'), e('d-e', 'd', 'e')],
  graph: {},
});

describe('layered (hierarchical) layout', () => {
  it('tiers nodes by longest-path rank (TB): a<b,c<d<e on the rank axis', () => {
    const p = layout(dag(), { algorithm: 'hierarchical', direction: 'TB' }, { rankSep: 100, nodeSep: 50 });
    expect(p['a'].y).toBe(0); // rank 0
    expect(p['b'].y).toBe(100); // rank 1
    expect(p['c'].y).toBe(100); // same rank as b
    expect(p['d'].y).toBe(200); // rank 2 (longest path through b or c)
    expect(p['e'].y).toBe(300); // rank 3
  });

  it('LR direction puts ranks on the x axis', () => {
    const p = layout(dag(), { algorithm: 'hierarchical', direction: 'LR' }, { rankSep: 100 });
    expect(p['a'].x).toBe(0);
    expect(p['e'].x).toBe(300);
    expect(p['b'].x).toBe(p['c'].x); // same rank
  });

  it('honors a custom rankBy', () => {
    const p = layout(
      dag(),
      { algorithm: 'hierarchical', direction: 'TB' },
      { rankBy: (id) => (id === 'a' ? 0 : 1), rankSep: 10 },
    );
    expect(p['a'].y).toBe(0);
    expect(p['b'].y).toBe(10);
    expect(p['e'].y).toBe(10);
  });
});

describe('an edge to an id that is no node (#71)', () => {
  const dangling = (...edges: ReturnType<typeof e>[]): CanonicalGraph => ({ ...dag(), edges: [...dag().edges, ...edges] });

  it.each(['hierarchical', 'radial', 'swimlane', 'circular', 'force'] as const)('changes nothing in a %s layout', (algorithm) => {
    const spec = { algorithm, params: { focus: ['a'] } };
    const out = layout(dangling(e('x1', 'a', 'ghost'), e('x2', 'ghost', 'e'), e('x3', 'gone', 'ghost')), spec);
    expect(out).toEqual(layout(dag(), spec)); // no flattened ranks, no shortcut through the missing node, no position for it
  });
});

describe('a cycle', () => {
  it('does not flatten the layout: the edge that closes it points back up, the rest keep their ranks', () => {
    const g = dag();
    const back = { ...g, edges: [...g.edges, e('e-b', 'e', 'b'), e('self', 'c', 'c')] };
    const spec = { algorithm: 'hierarchical' } as const;
    expect(layout(back, spec)).toEqual(layout(g, spec));
    const ring: CanonicalGraph = { ...g, nodes: [n('p'), n('q'), n('r')], edges: [e('1', 'p', 'q'), e('2', 'q', 'r'), e('3', 'r', 'p')] };
    const p = layout(ring, spec, { rankSep: 10 });
    expect([p['p'].y, p['q'].y, p['r'].y]).toEqual([0, 10, 20]);
  });

  it('repeated edge ids do not count as one edge', () => {
    const g: CanonicalGraph = { ...dag(), nodes: [n('p'), n('q'), n('r')], edges: [e('same', 'p', 'q'), e('same', 'q', 'r'), e('same', 'r', 'p')] };
    const p = layout(g, { algorithm: 'dagre' }, { rankSep: 10 });
    expect([p['p'].y, p['q'].y, p['r'].y]).toEqual([0, 10, 20]);
  });

  it('leaves what is outside it in order, whatever was declared first', () => {
    const ranks = (nodes: string, ...edges: string[]) => {
      const g: CanonicalGraph = { ...dag(), nodes: [...nodes].map((id) => n(id)), edges: edges.map((x, i) => e(`e${i}`, x[0], x[1])) };
      return Object.fromEntries(Object.entries(layout(g, { algorithm: 'dagre' }, { rankSep: 1 })).map(([id, at]) => [id, at.y]));
    };
    expect(ranks('adbc', 'ad', 'ab', 'bc', 'cb', 'cd')).toEqual({ a: 0, b: 1, c: 2, d: 3 });
    expect(ranks('sxy', 'xy', 'yx', 'ys')).toEqual({ x: 0, y: 1, s: 2 });
  });

  it('random graphs: every edge that is on no cycle points down', () => {
    let seed = 7;
    const below = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
    for (let run = 0; run < 200; run++) {
      const ids = Array.from({ length: 2 + below(9) }, (_, i) => `n${i}`);
      const edges = Array.from({ length: below(16) }, (_, i) => e(`e${i}`, ids[below(ids.length)], ids[below(ids.length)]));
      const p = layout({ ...dag(), nodes: ids.map((id) => n(id)), edges }, { algorithm: 'dagre' });
      const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
        from === to || (!seen.has(from) && !!seen.add(from) && edges.some((x) => x.source === from && reaches(x.target, to, seen)));
      for (const x of edges) if (!reaches(x.target, x.source)) expect(p[x.target].y).toBeGreaterThan(p[x.source].y);
    }
  });

  it('an undirected graph is ranked by distance from the first node', () => {
    const g: CanonicalGraph = { ...dag(), directed: false, nodes: [n('hub'), n('a'), n('b'), n('c'), n('far')], edges: [e('1', 'a', 'hub'), e('2', 'hub', 'b'), e('3', 'c', 'hub'), e('4', 'b', 'c'), e('5', 'far', 'c')] };
    const p = layout(g, { algorithm: 'dagre' }, { rankSep: 1 });
    expect(['hub', 'a', 'b', 'c', 'far'].map((id) => p[id].y)).toEqual([0, 1, 1, 1, 2]);
  });
});

/** `count` groups of `size` nodes, a chain in each, one edge from each group to the next, and a node in no group. */
const clusters = (count: number, size: number): CanonicalGraph => {
  const id = (g: number, i: number) => `g${g}n${i}`;
  const range = (k: number) => Array.from({ length: k }, (_, i) => i);
  return {
    directed: true, multigraph: false, graph: {},
    nodes: [...range(size).flatMap((i) => range(count).map((g) => n(id(g, i), `t${g}`))), n('alone')],
    edges: range(count).flatMap((g) => [...range(size - 1).map((i) => e(`${g}-${i}`, id(g, i), id(g, i + 1))), ...(g + 1 < count ? [e(`x${g}`, id(g, 0), id(g + 1, 0))] : [])]),
  };
};
const groupOf = (id: string): string | null => /^g\d+/.exec(id)?.[0] ?? null;
type Box = { left: number; right: number; top: number; bottom: number };
const boxes = (p: Record<string, { x: number; y: number }>): Record<string, Box> => {
  const out: Record<string, Box> = {};
  for (const [id, { x, y }] of Object.entries(p)) {
    const key = groupOf(id) ?? id;
    const b = (out[key] ??= { left: x, right: x, top: y, bottom: y });
    Object.assign(b, { left: Math.min(b.left, x), right: Math.max(b.right, x), top: Math.min(b.top, y), bottom: Math.max(b.bottom, y) });
  }
  return out;
};
/** The gap between two boxes: how far apart they are along the axis that keeps them apart. */
const gap = (a: Box, b: Box): number => Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
const leastGap = (bs: Record<string, Box>, of: (key: string) => boolean = () => true): number => {
  const keys = Object.keys(bs);
  return Math.min(...keys.flatMap((a, i) => keys.slice(i + 1).filter((b) => of(a) && of(b)).map((b) => gap(bs[a], bs[b]))));
};

describe('groupBy (compound layouts, #71)', () => {
  it.each(
    (['hierarchical', 'force'] as const).flatMap((algorithm) => (['TB', 'LR', 'BT', 'RL'] as const).map((direction) => [algorithm, direction] as const)),
  )('%s %s: no other node falls among the members of a group', (algorithm, direction) => {
    const g = clusters(5, 6);
    const p = layout(g, { algorithm, direction }, { nodeSep: 50, rankSep: 60, groupBy: groupOf });
    expect(Object.keys(p).sort()).toEqual(g.nodes.map((x) => String(x.id)).sort());
    expect(Object.values(p).every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
    const bs = boxes(p);
    expect(leastGap(bs, (key) => key !== 'alone')).toBeGreaterThanOrEqual(99.99); // groupSep: twice nodeSep
    expect(leastGap(bs)).toBeGreaterThanOrEqual(74.99); // a node in no group brings half of nodeSep
  });

  it('layered: groups follow the edges between them, also around a cycle, and groupSep sets their distance', () => {
    const g = clusters(3, 2);
    const cyclic = { ...g, edges: [...g.edges, e('back', 'g2n0', 'g0n0')] };
    const p = layout(cyclic, { algorithm: 'dagre', direction: 'TB' }, { nodeSep: 50, rankSep: 60, groupSep: 200, groupBy: groupOf });
    expect(p['g0n1'].y - p['g0n0'].y).toBe(60); // as its own layout has it
    expect(p['g1n0'].y - p['g0n1'].y).toBe(200);
    expect(p['g2n0'].y - p['g1n1'].y).toBe(200);
  });

  it('a dangling edge changes nothing, and the callbacks see the whole graph', () => {
    const g = clusters(3, 3);
    const more = { ...g, edges: [...g.edges, e('d1', 'g0n0', 'ghost'), e('d2', 'ghost', 'g2n1'), e('d3', 'ghost', 'gone')] };
    const seen = new Set<unknown>();
    const seeing = (id: string, graph: unknown) => (seen.add(graph), groupOf(id));
    for (const algorithm of ['hierarchical', 'force'] as const) expect(layout(more, { algorithm }, { groupBy: seeing })).toEqual(layout(g, { algorithm }, { groupBy: groupOf }));
    layout(more, { algorithm: 'dagre' }, { groupBy: groupOf, rankBy: (id, graph) => (seen.add(graph), Number(id.at(-1)) || 0) });
    expect([...seen]).toEqual([more]);
    layout(more, { algorithm: 'force' }, { force: (graph) => (expect(graph.edges).toHaveLength(g.edges.length), Object.fromEntries(graph.nodes.map((x) => [x.id, { x: 0, y: 0 }]))) });
  });

  it('with no node in a group, is the layout without it', () => {
    for (const algorithm of ['hierarchical', 'force'] as const) expect(layout(dag(), { algorithm }, { groupBy: () => null })).toEqual(layout(dag(), { algorithm }));
  });
});

describe('force layout', () => {
  const distance = (p: Record<string, { x: number; y: number }>, a: string, b: string) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y);

  it('is the same every time, puts linked nodes nearer than others, and no two in one place', () => {
    const g = clusters(4, 10);
    const p = layout(g, { algorithm: 'force' }, { nodeSep: 80 });
    expect(layout(g, { algorithm: 'force' }, { nodeSep: 80 })).toEqual(p);
    const ids = g.nodes.map((x) => String(x.id));
    const pairs = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => distance(p, a, b)));
    const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
    const linked = mean(g.edges.map((x) => distance(p, x.source, x.target)));
    expect(linked).toBeLessThan(mean(pairs) / 2);
    expect(linked).toBeGreaterThan(40);
    expect(linked).toBeLessThan(160);
    expect(Math.min(...pairs)).toBeGreaterThanOrEqual(39.99);
  });

  it('holds for no node, one node, no edge, a self-loop and a dense graph', () => {
    const of = (count: number, edges: (ids: string[]) => ReturnType<typeof e>[]): CanonicalGraph => {
      const ids = Array.from({ length: count }, (_, i) => `n${i}`);
      return { directed: false, multigraph: true, graph: {}, nodes: ids.map((id) => n(id)), edges: edges(ids) };
    };
    const all = [
      of(0, () => []), of(1, ([a]) => [e('s', a, a)]), of(30, () => []),
      of(20, (ids) => ids.flatMap((a, i) => ids.slice(i + 1).map((b) => e(`${a}${b}`, a, b)))),
    ];
    for (const g of all) {
      const p = Object.values(layout(g, { algorithm: 'force' }));
      expect(p).toHaveLength(g.nodes.length);
      expect(p.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
    }
  });

  describe('stays compact', () => {
    let seed = 1;
    const below = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
    const random = (nodes: number, edges: number): CanonicalGraph => ({
      ...dag(), nodes: Array.from({ length: nodes }, (_, i) => n(`n${i}`)), edges: Array.from({ length: edges }, (_, i) => e(`e${i}`, `n${below(nodes)}`, `n${below(nodes)}`)),
    });
    const spread = (g: CanonicalGraph, options = {}) => {
      const at = Object.values(layout(g, { algorithm: 'force' }, { nodeSep: 80, ...options }));
      const range = (of: number[]) => Math.max(...of) - Math.min(...of);
      return Math.max(range(at.map((q) => q.x)), range(at.map((q) => q.y))) / (80 * Math.sqrt(at.length)); // 1: a square with a node every 80
    };
    // Made here, in this order, so that each is the same graph whichever tests run. One layout per test: the first two are
    // the slowest of the package, and a busy CI runner takes many times as long as a desk machine.
    const [dense, withBigGroup, sparse] = [random(1000, 10000), random(700, 2000), random(300, 300)];

    it('when the graph is dense', () => {
      expect(spread(dense)).toBeLessThan(5);
    });

    it('when one group is big', () => {
      const bigGroup = (id: string) => (Number(id.slice(1)) < 200 ? 'big' : null);
      expect(spread(withBigGroup, { groupBy: bigGroup })).toBeLessThan(5);
    });

    it('when the engine puts everything in one place', () => {
      const heap = (g: CanonicalGraph) => Object.fromEntries(g.nodes.map((x) => [x.id, { x: 0, y: 0 }]));
      expect(spread(sparse, { groupBy: (id: string) => `g${id}`, force: heap })).toBeLessThan(8);
    });
  });

  it('a few blocks nearly on a line do not fly apart', () => {
    const count = (k: number, ...edges: [number, number][]): CanonicalGraph => ({ ...dag(), nodes: Array.from({ length: k }, (_, i) => n(`n${i}`)), edges: edges.map(([a, b], i) => e(`e${i}`, `n${a}`, `n${b}`)) });
    const width = (g: CanonicalGraph, options: object) => {
      const at = Object.values(layout(g, { algorithm: 'force' }, { nodeSep: 80, ...options }));
      return Math.max(...(['x', 'y'] as const).map((k) => Math.max(...at.map((q) => q[k])) - Math.min(...at.map((q) => q[k]))));
    };
    expect(width(count(7, [0, 6]), { groupBy: (id: string) => (id === 'n6' ? null : 'g') })).toBeLessThan(600);
    const onALine = (g: CanonicalGraph, { distance }: { distance: number }) => Object.fromEntries(g.nodes.map((x, i) => [x.id, { x: i * distance, y: 0 }]));
    for (const k of [2, 3, 5]) {
      expect(width(count(4 * k), { groupBy: (id: string) => `g${Number(id.slice(1)) % k}`, force: onALine })).toBeLessThan(400 * k); // each takes 400 with its room
    }
  });

  it('with no distance asked for, gives numbers all the same', () => {
    for (const groupBy of [undefined, () => 'all']) {
      for (const at of Object.values(layout(dag(), { algorithm: 'force' }, { nodeSep: 0, groupBy }))) expect([at.x, at.y].every(Number.isFinite)).toBe(true);
    }
  });

  it('names the node an engine forgot', () => {
    expect(() => layout(dag(), { algorithm: 'force' }, { groupBy: () => 'all', force: () => ({}) })).toThrow(/no position for the node "a"/);
  });

  it('uses the engine it is given', () => {
    const p = layout(dag(), { algorithm: 'force' }, { nodeSep: 30, force: (g, { distance: d }) => Object.fromEntries(g.nodes.map((x, i) => [x.id, { x: i * d, y: 0 }])) });
    expect(p['c']).toEqual({ x: 60, y: 0 });
  });
});

describe('radial (ego) layout', () => {
  it('places the focus at the centre and rings by hop distance', () => {
    const p = layout(dag(), { algorithm: 'radial', params: { focus: ['a'] } }, { rankSep: 100 });
    expect(p['a']).toEqual({ x: 0, y: 0 });
    const radius = (id: string) => Math.round(Math.hypot(p[id].x, p[id].y));
    expect(radius('b')).toBe(100); // ring 1
    expect(radius('c')).toBe(100);
    expect(radius('d')).toBe(200); // ring 2
    expect(radius('e')).toBe(300); // ring 3
  });
});

describe('swimlane layout', () => {
  it('partitions nodes into lanes by node type (default)', () => {
    const p = layout(dag(), { algorithm: 'swimlane', direction: 'TB' }, { rankSep: 200 });
    // type A = lane 0 (x=0), type B = lane 1 (x=200)
    expect(p['a'].x).toBe(0);
    expect(p['d'].x).toBe(0);
    expect(p['b'].x).toBe(200);
    expect(p['c'].x).toBe(200);
    expect(p['e'].x).toBe(200);
  });
});

describe('circular / preset / applyLayout', () => {
  it('circular places every node on one ring (equal radius)', () => {
    const p = layout(dag(), { algorithm: 'circular' }, { nodeSep: 60 });
    const radii = Object.values(p).map((q) => Math.round(Math.hypot(q.x, q.y)));
    expect(new Set(radii).size).toBe(1);
  });

  it('preset passes positions through unchanged', () => {
    const positions = { a: { x: 1, y: 2 } };
    const p = layout(dag(), { algorithm: 'preset', positions });
    expect(p['a']).toEqual({ x: 1, y: 2 });
  });

  it('applyLayout returns a GraphLayout with positions filled', () => {
    const spec = applyLayout(dag(), { algorithm: 'hierarchical', direction: 'TB' });
    expect(spec.algorithm).toBe('hierarchical');
    expect(Object.keys(spec.positions ?? {})).toContain('a');
  });
});

describe('separate, the contrived cases (#75)', () => {
  const clear = (boxes: CentredBox[]): boolean => boxes.every((a, i) => boxes.slice(i + 1).every((b) => Math.abs(a.x - b.x) >= (a.width + b.width) / 2 - 1e-2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2 - 1e-2));
  const span = (boxes: CentredBox[], axis: 'x' | 'y', side: 'width' | 'height'): number => Math.max(...boxes.map((b) => b[axis] + b[side] / 2)) - Math.min(...boxes.map((b) => b[axis] - b[side] / 2));

  it('leaves two crossing boxes with no area somewhere', () => {
    const boxes = [{ x: 0, y: 0, width: 100, height: 0 }, { x: 0, y: 0, width: 0, height: 100 }, { x: 1, y: 1, width: 100, height: 0 }, { x: 1, y: 1, width: 0, height: 100 }];
    separate(boxes);
    expect(boxes.every((b) => Number.isFinite(b.x) && Number.isFinite(b.y))).toBe(true);
    expect(clear(boxes)).toBe(true);
  });

  it('keeps a hub with many small boxes about as tight as they need', () => {
    const small = Array.from({ length: 200 }, (_, i) => ({ x: 1500 * Math.cos(i), y: 1500 * Math.sin(i), width: 80, height: 80 }));
    const boxes = [{ x: 0, y: 0, width: 4000, height: 4000 }, ...small];
    separate(boxes);
    expect(clear(boxes)).toBe(true);
    expect(Math.max(span(boxes, 'x', 'width'), span(boxes, 'y', 'height'))).toBeLessThan(7000);
  });

  it('moves small boxes out of a very big one without spreading them far', () => {
    const boxes = [{ x: 0, y: 0, width: 5000, height: 5000 }, ...[[0.072, 0.452], [0.028, 0.449], [-0.042, -0.047]].map(([x, y]) => ({ x: x!, y: y!, width: 80, height: 80 }))];
    separate(boxes);
    expect(clear(boxes)).toBe(true);
    expect(Math.max(span(boxes, 'x', 'width'), span(boxes, 'y', 'height'))).toBeLessThan(5000 + 3 * 80);
  });
});

describe('radial: the rings have room for their nodes', () => {
  const star = (count: number, more: ReturnType<typeof e>[] = [], moreNodes: ReturnType<typeof n>[] = []): CanonicalGraph => {
    const leaves = Array.from({ length: count }, (_, i) => `leaf${i}`);
    return { ...dag(), nodes: [n('hub'), ...leaves.map((id) => n(id)), ...moreNodes], edges: [...leaves.map((id) => e(`hub-${id}`, 'hub', id)), ...more] };
  };
  const nearest = (p: Record<string, { x: number; y: number }>): number => {
    const all = Object.values(p);
    return Math.min(...all.flatMap((a, i) => all.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y))));
  };
  const spec = { algorithm: 'radial' } as const;

  it.each([1, 2, 12, 13, 40, 300])('the %i neighbours of a hub are `nodeSep` apart', (count) => {
    expect(nearest(layout(star(count), spec))).toBeGreaterThanOrEqual(80 - 1e-6);
    const { hub: _, ...ring } = layout(star(count), spec, { nodeSep: 200 });
    expect(nearest(ring)).toBeGreaterThanOrEqual(200 - 1e-6);
  });

  it('a ring outside a crowded one keeps its distance to it', () => {
    const p = layout(star(100, [e('next', 'leaf0', 'far')], [n('far'), n('alone')]), spec);
    const radius = (id: string) => Math.hypot(p[id].x, p[id].y);
    expect(radius('far') - radius('leaf0')).toBeCloseTo(160);
    expect(radius('alone') - radius('far')).toBeCloseTo(160); // what the focus does not reach is outside
  });

  it('a node beyond `radius` is outside the last ring, with those that nothing joins', () => {
    const p = layout(dag(), { algorithm: 'radial', params: { focus: ['a'] } }, { radius: 1 });
    expect(['a', 'b', 'c', 'd', 'e'].map((id) => Math.round(Math.hypot(p[id].x, p[id].y)))).toEqual([0, 160, 160, 320, 320]);
  });

  it('several nodes at the focus are apart, and inside the first ring', () => {
    const p = layout(dag(), { algorithm: 'radial', params: { focus: ['a', 'b', 'c'] } });
    expect(nearest(p)).toBeGreaterThanOrEqual(80 - 1e-6);
  });

  it('rings with room are where they were: one `rankSep` apart', () => {
    const p = layout(dag(), { algorithm: 'radial', params: { focus: ['a'] } });
    expect(['b', 'c', 'd', 'e'].map((id) => Math.round(Math.hypot(p[id].x, p[id].y)))).toEqual([160, 160, 320, 480]);
  });
});
