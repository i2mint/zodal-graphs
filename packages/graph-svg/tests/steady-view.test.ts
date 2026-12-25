// @vitest-environment happy-dom
// What must not move under the finger, and what the callbacks say when the mouse is gone.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSvgGraph, type SvgGraphOptions, type SvgGraphView } from '../src/index.js';
import { demoGraph, graphOf } from './fixture.js';

let view: SvgGraphView | undefined;
function mount(graph = demoGraph(), options: SvgGraphOptions = {}): SvgGraphView {
  const host = document.createElement('div');
  document.body.appendChild(host);
  view = createSvgGraph(host, graph, options);
  return view;
}
afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.replaceChildren();
});
const pointer = (type: string, x: number, y: number, pointerType = 'touch'): Event => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, clientX: x, clientY: y, button: 0, pointerType });
const on = (id: string): [number, number] => {
  const node = view!.scene.nodes.find((n) => n.id === id)!;
  const { k, x, y } = view!.getTransform();
  return [node.x * k + x, node.y * k + y];
};
const tap = (id: string): void => ['pointerdown', 'pointerup'].forEach((type) => view!.element.dispatchEvent(pointer(type, ...on(id))));
const places = (): [string, number, number][] => view!.scene.nodes.map((n) => [n.id, n.x, n.y]);

describe('the layout', () => {
  /** An engine that never answers the same twice, as those that start at random. */
  const restless = () => {
    let runs = 0;
    const force = vi.fn((graph: { nodes: readonly { id: string }[] }) => {
      runs++;
      return Object.fromEntries(graph.nodes.map((n, i) => [n.id, { x: i * 100 + runs * 7, y: (i % 2) * 100 + runs * 13 }]));
    });
    return { force, options: { layout: { algorithm: 'force' }, layoutOptions: { force } } as SvgGraphOptions };
  };

  it('does not run again for a selection: the nodes stay under the finger', () => {
    const { force, options } = restless();
    mount(demoGraph(), { ...options, positions: { d: { x: 900, y: 900 } } });
    const before = places();
    tap('b');
    view!.setSelection({ nodes: ['c'] });
    view!.update(undefined, { selected: { nodes: ['a'] } });
    view!.update(undefined, { nodeStyle: (n) => ({ r: n.id === 'a' ? 30 : 10 }) });
    view!.update(undefined, { ...options, selected: { nodes: ['a'] } }); // a host that passes everything each time
    expect(view!.getSelection().nodes).toEqual(['a']);
    expect(view!.scene.nodes[0]!.r).toBe(30);
    expect(places()).toEqual(before);
    expect(force).toHaveBeenCalledTimes(1);
  });

  it('runs again for a graph, for an option it reads, and when it is asked for', () => {
    const { force, options } = restless();
    const graph = demoGraph();
    const v = mount(graph, options);
    const asks: (() => void)[] = [
      () => v.update(graphOf(['a', 'b'])),
      () => v.update(undefined, { layoutOptions: { force, nodeSep: 50 } }),
      () => v.update(undefined, { layout: { algorithm: 'force' } }),
      () => v.update(),
    ];
    asks.forEach((ask, i) => {
      ask();
      expect(force).toHaveBeenCalledTimes(i + 2);
    });
    v.update(graph);
    v.update(graph); // the same one, changed in place perhaps
    expect(force).toHaveBeenCalledTimes(7);
    v.update(undefined, { groupBy: () => 'g' });
    expect(force.mock.calls.length).toBeGreaterThan(7);
    v.update(undefined, { positions: { a: { x: 1, y: 2 } }, groupBy: undefined });
    expect(places()[0]).toEqual(['a', 1, 2]);
    v.update(undefined, { positions: undefined });
    expect(places()[0]).not.toEqual(['a', 1, 2]);
    v.update(undefined, { layout: { algorithm: 'hierarchical' }, groupBy: () => 'g' });
    expect(v.scene.groups).toHaveLength(1);
  });

  it('a node that was added in place is placed, not on top of the first, whatever redraws', () => {
    const redraws = [() => view!.update(undefined, { nodeStyle: () => ({ r: 9 }) }), () => view!.setSelection({ nodes: ['b'] }), () => tap('b')];
    for (const redraw of redraws) {
      const graph = graphOf(['a', 'b'], [['a', 'b']]);
      mount(graph);
      (graph.nodes as unknown[]).push(graphOf(['c']).nodes[0]);
      redraw();
      expect(new Set(places().map(([, x, y]) => `${x} ${y}`)).size).toBe(3);
      view!.destroy();
    }
  });

  it('runs for a graph that comes with other options too, new or the same one', () => {
    const graph = graphOf(['a', 'b'], [['a', 'b']]);
    const { force, options } = restless();
    mount(graph, options);
    view!.update(graph, { ...options, selected: { nodes: ['a'] } });
    expect(force).toHaveBeenCalledTimes(2);
    view!.update(graphOf(['b', 'a'], [['a', 'b']]), { ...options, selected: { nodes: ['a'] } });
    expect(force).toHaveBeenCalledTimes(3);
  });

  it('an entry of `positions` that was changed in place shows with the next redraw, and one that cannot be drawn runs nothing', () => {
    const positions: Record<string, { x: number; y: number }> = { a: { x: 1, y: 2 } };
    const { force, options } = restless();
    mount(graphOf(['a', 'b']), { ...options, positions });
    positions.a = { x: 100, y: 77 };
    view!.update(undefined, { ...options, positions });
    expect(places()[0]).toEqual(['a', 100, 77]);
    positions.a.y = 5;
    view!.setSelection({ nodes: ['b'] });
    expect(places()[0]).toEqual(['a', 100, 5]);
    expect(force).toHaveBeenCalledTimes(3);
    for (const bad of [{ x: NaN, y: 0 }, { x: 0, y: NaN }]) {
      positions.b = bad;
      view!.setSelection({ nodes: [bad.x === 0 ? 'a' : 'b'] });
      view!.setSelection({ nodes: [] });
    }
    expect(force).toHaveBeenCalledTimes(3);
  });

  it('a hint that was changed in place shows with update(), and not before', () => {
    const graph = graphOf([{ id: 'a', position: { x: 1, y: 1 } }, { id: 'b', position: { x: 90, y: 1 } }]);
    mount(graph);
    graph.nodes[0]!.position!.x = 40;
    view!.setSelection({ nodes: ['b'] });
    expect(places()[0]).toEqual(['a', 1, 1]);
    view!.update();
    expect(places()[0]).toEqual(['a', 40, 1]);
  });
});

describe('onHover', () => {
  it('says null once when the mouse leaves the picture', () => {
    const onHover = vi.fn();
    mount(demoGraph(), { onHover });
    const svg = view!.element;
    svg.dispatchEvent(pointer('pointerleave', 900, 900, 'mouse'));
    expect(onHover).not.toHaveBeenCalled();
    svg.dispatchEvent(pointer('pointermove', ...on('a'), 'mouse'));
    svg.dispatchEvent(pointer('pointerleave', 10, 10, 'touch')); // a finger lifts while the mouse rests
    expect(onHover).toHaveBeenCalledTimes(1);
    svg.dispatchEvent(pointer('pointerleave', 900, 900, 'mouse'));
    svg.dispatchEvent(pointer('pointerleave', 900, 900, 'mouse'));
    svg.dispatchEvent(pointer('pointermove', ...on('a'), 'mouse'));
    expect(onHover.mock.calls).toEqual([[{ kind: 'node', id: 'a' }], [null], [{ kind: 'node', id: 'a' }]]);
    view!.destroy();
    svg.dispatchEvent(pointer('pointerleave', 900, 900, 'mouse'));
    expect(onHover).toHaveBeenCalledTimes(3);
  });
});

describe('the fit of a wide graph', () => {
  const ids = Array.from({ length: 800 }, (_, i) => `n${i}`);
  const chain = graphOf(ids, ids.slice(1).map((id, i): [string, string] => [ids[i]!, id])); // the longest: ranks are further apart than nodes
  const wheel = (deltaY: number): number => {
    view!.element.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { clientX: 9, clientY: 9, deltaY }));
    return view!.getTransform().k;
  };
  const roomOf = (width: number, height: number): void => {
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ left: 0, top: 0, x: 0, y: 0, width, height, right: width, bottom: height, toJSON() {} }) as DOMRect);
  };
  afterEach(() => void vi.restoreAllMocks());

  it('shows all of it, also on a phone, and the user can zoom back out to that', () => {
    roomOf(320, 500);
    const v = mount(chain, { layout: { algorithm: 'hierarchical', direction: 'LR' } });
    const { k, x } = v.getTransform();
    for (const n of v.scene.nodes) expect(n.x * k + x > 0 && n.x * k + x < 320).toBe(true);
    expect(wheel(300)).toBe(k); // no further, and no jump
    expect(wheel(-300)).toBeGreaterThan(k);
    wheel(300);
    expect(wheel(300) / k).toBeCloseTo(1);
  });

  it('shows all of a hub with 800 neighbours, on a ring that has room for them', () => {
    roomOf(360, 400);
    const v = mount(graphOf(['hub', ...ids], ids.map((id): [string, string] => ['hub', id])), { layout: { algorithm: 'radial', params: { focus: ['hub'] } } });
    const { k, x, y } = v.getTransform();
    expect(v.scene.nodes.filter((n) => n.x * k + x > 0 && n.x * k + x < 360 && n.y * k + y > 0 && n.y * k + y < 400)).toHaveLength(801);
    expect(Math.hypot(v.scene.nodes[1]!.x, v.scene.nodes[1]!.y)).toBeGreaterThan(10000); // 800 times 80, around
  });

  it('a limit that the page sets holds, and a small graph cannot be zoomed out of sight', () => {
    expect(mount(chain, { minZoom: 0.5 }).getTransform().k).toBe(0.5);
    view!.destroy();
    mount();
    for (let i = 0; i < 40; i++) wheel(300);
    expect(view!.getTransform().k).toBe(0.05);
  });

  it('a view that the page has set further out stays there when the user zooms out', () => {
    mount(chain, { autoFit: false });
    view!.setTransform({ k: 0.002, x: 7, y: 7 });
    expect(wheel(300)).toBe(0.002);
    expect(wheel(-300)).toBeGreaterThan(0.002);
  });

  it('is for the shapes: a name or a group title without end does not shrink the graph out of sight', () => {
    const long = 'x'.repeat(20000);
    for (const [name, options] of [['a', { groupBy: () => long }], [long, { labelMinZoom: 0 }]] as const) {
      const { scene, ...v } = mount(graphOf(['b', name, 'c'], [['b', name], [name, 'c']]), options);
      const { k, x } = v.getTransform();
      expect(k).toBeGreaterThanOrEqual(0.05);
      for (const n of scene.nodes) expect(n.x * k + x).toBeCloseTo(400);
      v.destroy();
    }
  });

  it('a picture smaller than its padding still shows the graph', () => {
    roomOf(40, 30);
    const v = mount();
    const { k, x, y } = v.getTransform();
    const drawn = v.scene.bounds!;
    expect([drawn.minX * k + x > 0, drawn.maxX * k + x < 40, drawn.minY * k + y > 0, drawn.maxY * k + y < 30]).toEqual([true, true, true, true]);
    expect((drawn.maxY - drawn.minY) * k).toBeGreaterThan(10);
  });
});
