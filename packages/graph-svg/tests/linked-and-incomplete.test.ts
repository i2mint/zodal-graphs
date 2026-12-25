// @vitest-environment happy-dom
// Two linked views, records with a hole in them, and names in the picture: what a caller meets first.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildScene, createSvgGraph, fitTransform, IDENTITY, type SceneOptions, type SvgGraphOptions, type SvgGraphView } from '../src/index.js';
import { demoGraph, graphOf } from './fixture.js';

const views: SvgGraphView[] = [];
/** A view in an 800 x 600 picture (what `size` falls back to where there is no layout, as here). */
function mount(graph = demoGraph(), options: SvgGraphOptions = {}): SvgGraphView {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const view = createSvgGraph(host, graph, options);
  views.push(view);
  return view;
}
const pointer = (type: string, x: number, y: number): Event => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, clientX: x, clientY: y, button: 0, pointerType: 'touch' });
function tap(view: SvgGraphView, id: string): void {
  const node = view.scene.nodes.find((n) => n.id === id)!;
  const { k, x, y } = view.getTransform();
  for (const type of ['pointerdown', 'pointerup']) view.element.dispatchEvent(pointer(type, node.x * k + x, node.y * k + y));
}

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  document.body.replaceChildren();
});

describe('linked views', () => {
  it('two views that mirror each other settle after one round', () => {
    const calls: string[] = [];
    const one = mount(demoGraph(), { onSelect: (s) => (calls.push('one'), two.setSelection(s)) });
    const two: SvgGraphView = mount(demoGraph(), { onSelect: (s) => (calls.push('two'), one.setSelection(s)) });
    tap(one, 'b');
    expect(calls).toEqual(['one', 'two']);
    expect([one.getSelection().nodes, two.getSelection().nodes]).toEqual([['b'], ['b']]);
    two.setSelection({ edges: ['e1'] });
    expect(calls).toEqual(['one', 'two', 'two', 'one']);
    expect(one.getSelection()).toEqual({ nodes: [], edges: ['e1'] });
  });

  it('settle also when one of them holds only a part of the graph', () => {
    const calls: string[] = [];
    const all = mount(demoGraph(), { onSelect: (s) => (calls.push('all'), part.setSelection(s)) });
    const part: SvgGraphView = mount(graphOf(['a', 'b']), { onSelect: (s) => (calls.push('part'), all.setSelection(s)) });
    tap(all, 'c');
    expect(calls).toEqual(['all', 'part']);
    expect(all.getSelection().nodes).toEqual(['c']);
  });

  it('setSelection with what is selected already neither redraws nor calls', () => {
    const onSelect = vi.fn();
    const view = mount(demoGraph(), { onSelect, selected: { nodes: ['a', 'b'] } });
    const { scene } = view;
    view.setSelection({ nodes: ['b', 'a', 'a'] });
    expect(onSelect).not.toHaveBeenCalled();
    expect(view.scene).toBe(scene);
    view.setSelection({});
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe('a node with a hole in its data', () => {
  const sized = graphOf([{ id: 'a', data: { size: 4 } }, { id: 'b', data: { size: 9 } }, { id: 'c', data: {} }], [['a', 'b'], ['b', 'c']]);
  const size = (n: { data?: unknown }): number => (n.data as { size?: number }).size as number;

  it('without a usable size it gets the default one, and the picture is fitted', () => {
    for (const bad of [NaN, undefined, null, Infinity, -3, '7']) {
      const view = mount(sized, { nodeStyle: (n) => ({ r: size(n) ? 4 * Math.sqrt(size(n)) : (bad as number) }) });
      expect(view.scene.nodes.map((n) => n.r)).toEqual([8, 12, 14]);
      expect(Object.values(view.getTransform()).every(Number.isFinite)).toBe(true);
      tap(view, 'b');
      expect(view.getSelection().nodes).toEqual(['b']);
    }
  });

  it('a size of 0 is a size', () => {
    expect(buildScene(sized, { nodeStyle: () => ({ r: 0, opacity: 0 }) }).nodes[0]).toMatchObject({ r: 0, opacity: 0 });
  });

  it('a hook that has nothing for a key leaves the default', () => {
    const none = {} as Record<string, never>;
    const plain = buildScene(sized, { groupBy: () => 'g' });
    const hooked = buildScene(sized, {
      groupBy: () => 'g',
      nodeStyle: (n) => ({ fill: none[n.id], stroke: none[n.id], label: none[n.id], opacity: none[n.id] }),
      edgeStyle: (e) => ({ stroke: none[e.id], width: NaN, opacity: undefined, dashed: undefined }),
      groupStyle: () => ({ fill: undefined, stroke: undefined }),
    });
    expect(hooked).toEqual(plain);
  });

  it('a label that is no text is written as text, and none stays none', () => {
    const labels: Record<string, unknown> = { a: 12, b: undefined, c: '' };
    expect(buildScene(sized, { label: (n) => labels[n.id] as string }).nodes.map((n) => n.label)).toEqual(['12', '', '']);
    expect(buildScene(sized, { nodeStyle: (n) => ({ label: labels[n.id] as string }) }).nodes.map((n) => n.label)).toEqual(['12', 'b', '']);
  });
});

describe('a position with a hole in it', () => {
  const chain = graphOf(['a', 'b', 'c'], [['a', 'b'], ['b', 'c']]);
  const placed = (options: SceneOptions, graph = chain): Record<string, [number, number]> => Object.fromEntries(buildScene(graph, options).nodes.map((n) => [n.id, [n.x, n.y]]));

  it('counts as not given: the layout places the node', () => {
    const laidOut = placed({});
    for (const bad of [{ x: NaN, y: 0 }, { x: 0, y: Infinity }, { x: 5 }, null]) {
      expect(placed({ positions: { b: bad as { x: number; y: number } } })).toEqual(laidOut);
    }
    const view = mount(chain, { positions: { b: { x: NaN, y: 0 } } });
    expect(Object.values(view.getTransform()).every(Number.isFinite)).toBe(true);
  });

  it("falls through a preset or an engine that has none, to the node's own hint, then the origin", () => {
    const hinted = graphOf(['a', { id: 'b', position: { x: 7, y: 8 } }, 'c']);
    const layout = { algorithm: 'preset' as const, positions: { a: { x: 1, y: 2 }, b: { x: NaN, y: NaN }, c: { x: NaN, y: 3 } } };
    expect(placed({ layout }, hinted)).toEqual({ a: [1, 2], b: [7, 8], c: [0, 0] });
  });

  it('one bad hint among hints: the layout runs, as when it is missing', () => {
    const hints = (b: unknown) => graphOf([{ id: 'a', position: { x: 1, y: 1 } }, { id: 'b', position: b }, { id: 'c', position: { x: 3, y: 3 } }], [['a', 'b'], ['b', 'c']]);
    expect(placed({}, hints({ x: NaN, y: 2 }))).toEqual(placed({}, hints(undefined)));
  });

  it('a node may be called like something every object has', () => {
    for (const id of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      const graph = graphOf(['a', id, 'c'], [['a', id], [id, 'c']]);
      for (const options of [{ positions: { a: { x: 5, y: 5 } } }, { layout: { algorithm: 'preset' as const, positions: { a: { x: 5, y: 5 } } } }]) {
        for (const n of buildScene(graph, options).nodes) expect([id, Number.isFinite(n.x), Number.isFinite(n.y)]).toEqual([id, true, true]);
      }
    }
    const positions = JSON.parse('{"__proto__": {"x": 9, "y": 9}}') as SceneOptions['positions'];
    expect(buildScene(graphOf(['a', '__proto__']), { positions }).nodes[1]).toMatchObject({ x: 9, y: 9 });
  });

  it('fitTransform answers a usable transform for any box', () => {
    const limits = { minZoom: 0.05, maxZoom: 8 };
    expect(fitTransform({ minX: NaN, minY: 0, maxX: 1, maxY: 1 }, 800, 600, 24, limits)).toEqual(IDENTITY);
    expect(fitTransform({ minX: -Infinity, minY: 0, maxX: Infinity, maxY: 1 }, 800, 600, 24, limits)).toEqual(IDENTITY);
    expect(fitTransform({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, NaN, 600, 24, limits)).toEqual(IDENTITY);
  });
});

describe('the fit counts the names', () => {
  const LR = { layout: { algorithm: 'hierarchical', direction: 'LR' } } as const;
  const chain = (...names: string[]) => graphOf(names.map((name, i) => ({ id: `n${i}`, data: { name } })), names.slice(1).map((_, i): [string, string] => [`n${i}`, `n${i + 1}`]));
  /** The least room between a label, of `perCharacter` font sizes a character, and the sides of the 800 px picture. */
  const room = (view: SvgGraphView, perCharacter = 0.6): number => {
    const { k, x } = view.getTransform();
    return Math.min(...view.scene.nodes.flatMap((n) => {
      const half = (n.label.length * perCharacter * 12) / 2;
      return [(n.x - half) * k + x, 800 - ((n.x + half) * k + x)];
    }));
  };

  it('the first and the last name of a small left-to-right graph are inside', () => {
    for (const names of [['Customer accounts service', 'Orders', 'Payments reconciliation'], ['Order intake', 'Customers'], ['Customer accounts', 'b', 'c', 'd', 'Customer accounts']]) {
      const view = mount(chain(...names), LR);
      expect(view.getTransform().k).toBeGreaterThanOrEqual(0.5); // where names are shown
      expect(room(view)).toBeGreaterThanOrEqual(24 - 1e-6);
    }
    expect(room(mount(chain('顧客口座管理サービス', 'b'), LR), 1)).toBeGreaterThanOrEqual(24 - 1e-6); // a full-width character is as wide as it is high
  });

  it('the name under the lowest node, and the title of a small group, are inside', () => {
    const view = mount(chain('a', 'b'));
    const { k, y } = view.getTransform();
    expect((Math.max(...view.scene.nodes.map((n) => n.y + n.r)) + 16) * k + y).toBeLessThan(600);
    const grouped = mount(graphOf(['a']), { groupBy: () => 'A group with a long name to show' });
    const t = grouped.getTransform();
    expect((grouped.scene.groups[0]!.box.minX + 10 + 32 * 7.2) * t.k + t.x).toBeLessThan(800);
  });

  it('a small graph is not blown up: at most 1.5 times its size, unless the zoom limits say otherwise', () => {
    const one = graphOf(['a']);
    const zoom = (options: SvgGraphOptions): number => mount(one, options).getTransform().k;
    expect([zoom({}), zoom({ maxZoom: 1 }), zoom({ minZoom: 2 }), zoom({ minZoom: 0.5, maxZoom: 20 })]).toEqual([1.5, 1, 2, 1.5]);
    const view = mount(one);
    view.setTransform({ k: 6, x: 0, y: 0 }); // the user may go further
    expect(view.getTransform().k).toBe(6);
  });

  it('names too long to be shown whole do not shrink the graph until they are hidden', () => {
    const long = 'A sentence that somebody put in the name of a node, and that goes on and on. '.repeat(6);
    const bare = mount(chain('', '', ''), LR).getTransform().k;
    expect(mount(chain(long, long, long), LR).getTransform().k).toBeCloseTo(bare);
    // names that are not shown at the zoom of the fit take no room either
    expect(mount(chain('Customer accounts service', 'b', 'c'), { ...LR, labelMinZoom: 5 }).getTransform().k).toBeCloseTo(bare);
  });

  it('the bounds of the scene are still those of the shapes', () => {
    const shapes = buildScene(chain('Customer accounts service', 'b'), LR);
    expect(shapes.bounds).toEqual(buildScene(chain('', ''), LR).bounds);
  });
});
