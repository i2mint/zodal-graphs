import { describe, expect, it } from 'vitest';
import { buildScene, defaultLabel, fitTransform, hitTest, panBy, toGraph, toScreen, zoomAt, DEFAULT_PALETTE } from '../src/headless.js';
import { demoGraph } from './fixture.js';

const limits = { minZoom: 0.1, maxZoom: 10 };

describe('buildScene', () => {
  it('places every node with the layout, labels by name, colours by type, and drops a dangling edge', () => {
    const scene = buildScene(demoGraph());
    expect(scene.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(scene.nodes.map((n) => n.label)).toEqual(['Ada', 'Bo', 'Cairo', 'Drum']);
    expect(scene.nodes[0]!.fill).toBe(DEFAULT_PALETTE[0]);
    expect(scene.nodes[1]!.fill).toBe(scene.nodes[0]!.fill); // the same type, the same colour
    expect(new Set(scene.nodes.map((n) => n.fill)).size).toBe(3);
    expect(scene.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(scene.bounds).not.toBeNull();
    // layered: a is above b and d, b above c
    const y = Object.fromEntries(scene.nodes.map((n) => [n.id, n.y]));
    expect(y.a!).toBeLessThan(y.b!);
    expect(y.b!).toBeLessThan(y.c!);
  });

  it("pulls an edge's ends back to the nodes' rims", () => {
    const scene = buildScene(demoGraph(), { layout: { algorithm: 'preset', positions: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 0, y: 100 }, d: { x: 0, y: 200 } } } });
    const e1 = scene.edges.find((e) => e.id === 'e1')!;
    expect([e1.x1, e1.y1, e1.x2, e1.y2]).toEqual([14, 0, 86, 0]);
  });

  it("the caller's positions win over the layout, node by node; hooks override the defaults", () => {
    const scene = buildScene(demoGraph(), {
      positions: { c: { x: 500, y: 500 } },
      nodeStyle: (n) => (n.id === 'a' ? { r: 30, fill: '#000' } : undefined),
      edgeStyle: (e) => (e.id === 'e1' ? { dashed: true } : undefined),
      label: (n) => String(n.id).toUpperCase(),
      selected: { nodes: ['b'], edges: ['e2'] },
    });
    const byId = Object.fromEntries(scene.nodes.map((n) => [n.id, n]));
    expect([byId.c!.x, byId.c!.y]).toEqual([500, 500]);
    expect(byId.a).toMatchObject({ r: 30, fill: '#000', label: 'A', selected: false });
    expect(byId.b!.selected).toBe(true);
    expect(scene.edges.find((e) => e.id === 'e1')!.dashed).toBe(true);
    expect(scene.edges.find((e) => e.id === 'e2')!.selected).toBe(true);
  });

  it('draws a box around each compound group, containing its members', () => {
    const scene = buildScene(demoGraph(), { groupBy: (n) => (n.type === 'person' ? 'people' : null) });
    expect(scene.groups).toHaveLength(1);
    const [g] = scene.groups;
    expect(g!.members).toEqual(['a', 'b']);
    for (const id of g!.members) {
      const n = scene.nodes.find((x) => x.id === id)!;
      expect(n.x - n.r).toBeGreaterThanOrEqual(g!.box.minX);
      expect(n.x + n.r).toBeLessThanOrEqual(g!.box.maxX);
      expect(n.y - n.r).toBeGreaterThanOrEqual(g!.box.minY);
    }
  });

  it('lays a group out together, so its box holds no other node', () => {
    const groupBy = (n: { id: unknown }) => (n.id === 'a' || n.id === 'c' ? 'far apart' : null);
    for (const layout of [undefined, { algorithm: 'force' }] as const) {
      const { groups, nodes } = buildScene(demoGraph(), { groupBy, layout });
      const { box } = groups[0]!;
      const covered = nodes.filter((n) => n.x + n.r > box.minX && n.x - n.r < box.maxX && n.y + n.r > box.minY && n.y - n.r < box.maxY);
      expect(covered.map((n) => n.id)).toEqual(['a', 'c']);
    }
  });

  it('an empty graph has no bounds, and a label falls back to the id', () => {
    expect(buildScene({ ...demoGraph(), nodes: [], edges: [] }).bounds).toBeNull();
    expect(defaultLabel({ id: 'x', kind: 'entity' } as never)).toBe('x');
  });
});

describe('transform', () => {
  it('zoomAt keeps the point under the pointer fixed, and respects the limits', () => {
    const t = zoomAt({ k: 1, x: 10, y: 20 }, 2, 100, 100, limits);
    expect(toGraph(t, 100, 100)).toEqual(toGraph({ k: 1, x: 10, y: 20 }, 100, 100));
    expect(zoomAt({ k: 9, x: 0, y: 0 }, 5, 0, 0, limits).k).toBe(10);
    expect(zoomAt({ k: 0.2, x: 0, y: 0 }, 0.1, 0, 0, limits).k).toBe(0.1);
  });

  it('toScreen and toGraph are inverses; panBy moves the origin', () => {
    const t = { k: 2, x: 5, y: -3 };
    const p = toScreen(t, 7, 9);
    expect(toGraph(t, p.x, p.y)).toEqual({ x: 7, y: 9 });
    expect(panBy(t, 1, 1)).toEqual({ k: 2, x: 6, y: -2 });
  });

  it('fitTransform shows the box whole and centred', () => {
    const t = fitTransform({ minX: 0, minY: 0, maxX: 200, maxY: 100 }, 400, 400, 20, limits);
    expect(t.k).toBe(1.8);
    const c = toScreen(t, 100, 50);
    expect(c).toEqual({ x: 200, y: 200 });
    expect(fitTransform(null, 400, 400, 20, limits)).toEqual({ k: 1, x: 0, y: 0 });
  });
});

describe('hitTest', () => {
  const scene = buildScene(demoGraph(), { layout: { algorithm: 'preset', positions: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 100, y: 100 }, d: { x: 0, y: 100 } } }, groupBy: (n) => (n.type === 'person' ? 'people' : null) });

  it('finds a node, then an edge, then a group, then nothing', () => {
    expect(hitTest(scene, 2, 2)).toEqual({ kind: 'node', id: 'a' });
    expect(hitTest(scene, 50, 0)).toEqual({ kind: 'edge', id: 'e1' });
    expect(hitTest(scene, 50, -20)).toEqual({ kind: 'group', id: 'people' });
    expect(hitTest(scene, 400, 400)).toBeNull();
  });

  it('zoomed far out the reach is wide, but a tap in the middle of a node is that node, and between two the nearer rim wins', () => {
    const wide = 200; // the reach in graph units at a low zoom
    expect(hitTest(scene, 0, 0, wide)).toEqual({ kind: 'node', id: 'a' });
    expect(hitTest(scene, 100, 0, wide)).toEqual({ kind: 'node', id: 'b' });
    expect(hitTest(scene, 100, 100, wide)).toEqual({ kind: 'node', id: 'c' });
    expect(hitTest(scene, 30, 0, wide)).toEqual({ kind: 'node', id: 'a' }); // 30 from a, 70 from b
    expect(hitTest(scene, 70, 0, wide)).toEqual({ kind: 'node', id: 'b' });
  });

  it('a fat finger reaches further (slop)', () => {
    expect(hitTest(scene, -37, 0)).toBeNull();
    expect(hitTest(scene, -20, 0, 8)).toEqual({ kind: 'node', id: 'a' });
  });
});
