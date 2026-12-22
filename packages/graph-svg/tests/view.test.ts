// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSvgGraph, edgePoints, type Point, type SvgGraphView } from '../src/index.js';
import { demoGraph } from './fixture.js';

let view: SvgGraphView | undefined;
let host: HTMLElement;

function mount(options: Parameters<typeof createSvgGraph>[2] = {}): SvgGraphView {
  host = document.createElement('div');
  document.body.appendChild(host);
  // happy-dom has no layout: give the surface a size the fit can use
  host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} }) as DOMRect;
  view = createSvgGraph(host, demoGraph(), { layout: { algorithm: 'preset', positions: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 100, y: 100 }, d: { x: 0, y: 100 } } }, ...options });
  return view;
}

/** A pointer event with the fields the gestures read (happy-dom's PointerEvent has no pointerId init). */
function pointer(type: string, init: { id?: number; x: number; y: number; type?: string }): Event {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: init.id ?? 1, clientX: init.x, clientY: init.y, button: 0, pointerType: init.type ?? 'touch' });
}
/** How far a point is from the segment `a` to `b`. */
const toSegment = (p: Point, a: Point, b: Point): number => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const fire = (el: Element, e: Event): void => void el.dispatchEvent(e);
/** Where a graph point lands on screen now. */
const screenOf = (v: SvgGraphView, gx: number, gy: number): { x: number; y: number } => {
  const t = v.getTransform();
  return { x: gx * t.k + t.x, y: gy * t.k + t.y };
};

afterEach(() => {
  view?.destroy();
  host?.remove();
  view = undefined;
});

describe('createSvgGraph: what is drawn', () => {
  it('draws one circle per node, one line per edge that has both ends, labels as text, and arrows for a directed graph', () => {
    const v = mount();
    expect(v.element.querySelectorAll('circle')).toHaveLength(4);
    expect(v.element.querySelectorAll('line')).toHaveLength(3);
    expect([...v.element.querySelectorAll('.zg-labels text')].map((t) => t.textContent)).toEqual(['Ada', 'Bo', 'Cairo', 'Drum']);
    expect(v.element.querySelectorAll('polygon')).toHaveLength(3); // an arrowhead per directed edge, no marker ids to collide
    expect(host.contains(v.element)).toBe(true);
  });

  it('draws parallel edges and loops as curves, each with its arrowhead and its own tap', () => {
    const graph = demoGraph();
    const extra = [['back', 'b', 'a'], ['self', 'c', 'c']].map(([id, source, target]) => ({ id, source, target }) as unknown as (typeof graph.edges)[number]);
    const onTap = vi.fn();
    const v = mount({ onTap });
    v.update({ ...graph, edges: [...graph.edges, ...extra] });
    expect([...v.element.querySelectorAll('path')].map((p) => [p.getAttribute('data-edge'), p.getAttribute('fill'), /[QC]/.exec(p.getAttribute('d')!)![0]])).toEqual([['e1', 'none', 'Q'], ['back', 'none', 'Q'], ['self', 'none', 'C']]);
    expect(v.element.querySelectorAll('polygon')).toHaveLength(5);
    for (const [y, id] of [[9, 'e1'], [-9, 'back']] as const) {
      const p = screenOf(v, 50, y);
      fire(v.element, pointer('pointerdown', p));
      fire(v.element, pointer('pointerup', p));
      expect(onTap.mock.lastCall![0]).toEqual({ kind: 'edge', id });
    }
  });

  it('draws a curve on the course that a tap is judged by, up to its arrowhead', () => {
    const graph = demoGraph();
    const v = mount({ edgeStyle: () => ({ width: 4 }) });
    v.update({ ...graph, edges: [['one', 'a', 'b'], ['two', 'b', 'a'], ['self', 'c', 'c']].map(([id, source, target]) => ({ id, source, target }) as unknown as (typeof graph.edges)[number]) });
    for (const path of v.element.querySelectorAll('path')) {
      const course = edgePoints(v.scene.edges.find((e) => e.id === path.getAttribute('data-edge'))!);
      const n = path.getAttribute('d')!.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number);
      const drawn = edgePoints({ x1: n[0]!, y1: n[1]!, x2: n.at(-2)!, y2: n.at(-1)!, bend: Array.from({ length: n.length / 2 - 2 }, (_, i) => ({ x: n[2 + 2 * i]!, y: n[3 + 2 * i]! })) });
      for (const p of drawn) expect(Math.min(...course.slice(1).map((q, i) => toSegment(p, course[i]!, q)))).toBeLessThan(0.1);
      expect(Math.hypot(drawn.at(-1)!.x - course.at(-1)!.x, drawn.at(-1)!.y - course.at(-1)!.y)).toBeGreaterThan(8);
    }
  });

  it('gives each edge of a bundle its arrowhead, also between nodes that nearly touch', () => {
    const graph = demoGraph();
    const positions = { a: { x: 0, y: 0 }, b: { x: 30, y: 0 } };
    const edges = [0, 1, 2, 3].map((i) => ({ id: `p${i}`, source: 'a', target: 'b' }) as unknown as (typeof graph.edges)[number]);
    const v = mount({ positions });
    v.update({ ...graph, edges });
    expect(v.element.querySelectorAll('polygon')).toHaveLength(4);
  });

  it('keeps an arrowhead of a visible size between nodes less than 2 units apart', () => {
    const graph = demoGraph();
    const edges = [0, 1, 2].map((i) => ({ id: `p${i}`, source: 'a', target: 'b' }) as unknown as (typeof graph.edges)[number]);
    const v = mount({ positions: { a: { x: 0, y: 0 }, b: { x: 29, y: 0 } } }); // radii 14 and 14: a gap of 1
    v.update({ ...graph, edges });
    const heads = [...v.element.querySelectorAll('polygon')].map((h) => h.getAttribute('points')!.split(' ').map((p) => p.split(',').map(Number) as [number, number]));
    expect(heads).toHaveLength(3);
    for (const [tip, left, right] of heads) {
      const base = [(left![0] + right![0]) / 2, (left![1] + right![1]) / 2] as const;
      expect(Math.hypot(tip![0] - base[0], tip![1] - base[1])).toBeGreaterThan(3.9);
      expect(tip![0]).toBeGreaterThan(base[0]); // it points at `b`, on the right
    }
  });

  it('draws compound groups behind the nodes, with their name', () => {
    const v = mount({ groupBy: (n) => (n.type === 'person' ? 'people' : null) });
    expect(v.element.querySelectorAll('.zg-groups rect')).toHaveLength(1);
    expect(v.element.querySelector('.zg-groups text')!.textContent).toBe('people');
  });

  it('fits the whole graph into view on creation, and fit() brings it back', () => {
    const v = mount();
    const a = screenOf(v, 0, 0);
    const c = screenOf(v, 100, 100);
    for (const p of [a, c]) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(800);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(600);
    }
    v.setTransform({ k: 5, x: 1000, y: 1000 });
    v.fit();
    expect(screenOf(v, 0, 0)).toEqual(a);
  });

  it('update redraws with a new graph and refits; destroy removes the svg', () => {
    const v = mount();
    const smaller = { ...demoGraph(), nodes: demoGraph().nodes.slice(0, 2), edges: demoGraph().edges.slice(0, 1) };
    v.update(smaller);
    expect(v.element.querySelectorAll('circle')).toHaveLength(2);
    v.destroy();
    expect(host.querySelector('svg')).toBeNull();
  });
});

describe('createSvgGraph: gestures', () => {
  it('a drag pans, a small movement is a tap not a pan', () => {
    const v = mount({ selectMode: 'none' });
    const before = v.getTransform();
    fire(v.element, pointer('pointerdown', { x: 300, y: 300 }));
    fire(v.element, pointer('pointermove', { x: 340, y: 320 }));
    fire(v.element, pointer('pointerup', { x: 340, y: 320 }));
    expect(v.getTransform()).toEqual({ k: before.k, x: before.x + 40, y: before.y + 20 });
    const t2 = v.getTransform();
    fire(v.element, pointer('pointerdown', { x: 300, y: 300 }));
    fire(v.element, pointer('pointermove', { x: 302, y: 301 }));
    fire(v.element, pointer('pointerup', { x: 302, y: 301 }));
    expect(v.getTransform()).toEqual(t2);
  });

  it('the wheel zooms about the cursor and prevents the page from scrolling', () => {
    const v = mount();
    const before = v.getTransform();
    const p = screenOf(v, 100, 0);
    const wheel = Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { clientX: p.x, clientY: p.y, deltaY: -200 });
    fire(v.element, wheel);
    expect(wheel.defaultPrevented).toBe(true);
    const after = v.getTransform();
    expect(after.k).toBeGreaterThan(before.k);
    const q = screenOf(v, 100, 0);
    expect(q.x).toBeCloseTo(p.x, 6);
    expect(q.y).toBeCloseTo(p.y, 6);
  });

  it('two pointers pinch: the distance between them scales, and a pinch is never a tap', () => {
    const onTap = vi.fn();
    const v = mount({ onTap });
    v.setTransform({ k: 1, x: 0, y: 0 });
    const before = v.getTransform();
    fire(v.element, pointer('pointerdown', { id: 1, x: 300, y: 300 }));
    fire(v.element, pointer('pointerdown', { id: 2, x: 400, y: 300 }));
    fire(v.element, pointer('pointermove', { id: 2, x: 500, y: 300 })); // the spread doubles
    expect(v.getTransform().k).toBeCloseTo(before.k * 2, 6);
    fire(v.element, pointer('pointerup', { id: 2, x: 500, y: 300 }));
    fire(v.element, pointer('pointerup', { id: 1, x: 300, y: 300 }));
    expect(onTap).not.toHaveBeenCalled();
  });

  it('a tap on a node selects it (single), a tap on nothing clears, and the callbacks hear it', () => {
    const onTap = vi.fn();
    const onSelect = vi.fn();
    const v = mount({ onTap, onSelect });
    const a = screenOf(v, 0, 0);
    fire(v.element, pointer('pointerdown', { x: a.x, y: a.y }));
    fire(v.element, pointer('pointerup', { x: a.x, y: a.y }));
    expect(onTap).toHaveBeenLastCalledWith({ kind: 'node', id: 'a' }, expect.anything());
    expect(v.getSelection()).toEqual({ nodes: ['a'], edges: [] });
    expect(onSelect).toHaveBeenLastCalledWith({ nodes: ['a'], edges: [] });
    expect(v.element.querySelector('[data-node="a"]')!.getAttribute('stroke-width')).toBe('3');
    fire(v.element, pointer('pointerdown', { x: 5, y: 590 }));
    fire(v.element, pointer('pointerup', { x: 5, y: 590 }));
    expect(v.getSelection()).toEqual({ nodes: [], edges: [] });
    expect(onSelect).toHaveBeenLastCalledWith({ nodes: [], edges: [] });
  });

  it("'multiple' toggles each tapped node in and out", () => {
    const v = mount({ selectMode: 'multiple' });
    const a = screenOf(v, 0, 0);
    const b = screenOf(v, 100, 0);
    const tap = (p: { x: number; y: number }): void => {
      fire(v.element, pointer('pointerdown', p));
      fire(v.element, pointer('pointerup', p));
    };
    tap(a);
    tap(b);
    expect(v.getSelection().nodes.sort()).toEqual(['a', 'b']);
    tap(a);
    expect(v.getSelection().nodes).toEqual(['b']);
  });

  it('setSelection redraws the selected nodes and tells the caller', () => {
    const onSelect = vi.fn();
    const v = mount({ onSelect });
    v.setSelection({ nodes: ['c'] });
    expect(v.element.querySelector('[data-node="c"]')!.getAttribute('stroke-width')).toBe('3');
    expect(onSelect).toHaveBeenCalledWith({ nodes: ['c'], edges: [] });
  });

  it('a mouse passing over reports the element under it once', () => {
    const onHover = vi.fn();
    const v = mount({ onHover });
    const a = screenOf(v, 0, 0);
    fire(v.element, pointer('pointermove', { id: 9, x: a.x, y: a.y, type: 'mouse' }));
    fire(v.element, pointer('pointermove', { id: 9, x: a.x + 1, y: a.y, type: 'mouse' }));
    expect(onHover).toHaveBeenCalledTimes(1);
    expect(onHover).toHaveBeenCalledWith({ kind: 'node', id: 'a' });
  });

  it('destroy detaches the gestures', () => {
    const v = mount();
    const t = v.getTransform();
    const el = v.element;
    v.destroy();
    fire(el, pointer('pointerdown', { x: 300, y: 300 }));
    fire(el, pointer('pointermove', { x: 380, y: 300 }));
    expect(v.getTransform()).toEqual(t);
  });
});

describe('createSvgGraph: review fixes', () => {
  const tapAt = (v: SvgGraphView, p: { x: number; y: number }): void => {
    fire(v.element, pointer('pointerdown', p));
    fire(v.element, pointer('pointerup', p));
  };

  it('a node id and an edge id that are the same string are selected apart', () => {
    const g = demoGraph();
    g.edges[0]!.id = 'c' as never; // an edge called like the node `c`
    host = document.createElement('div');
    document.body.appendChild(host);
    host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} }) as DOMRect;
    view = createSvgGraph(host, g, { layout: { algorithm: 'preset', positions: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 100, y: 100 }, d: { x: 0, y: 100 } } } });
    const mid = screenOf(view, 50, 0);
    tapAt(view, mid);
    expect(view.getSelection()).toEqual({ nodes: [], edges: ['c'] });
    expect(view.scene.nodes.find((n) => n.id === 'c')!.selected).toBe(false);
    expect(view.scene.edges.find((e) => e.id === 'c')!.selected).toBe(true);
  });

  it('a drag is not a tap, and the content follows the finger the whole way', () => {
    const onTap = vi.fn();
    const v = mount({ onTap });
    const before = v.getTransform();
    fire(v.element, pointer('pointerdown', { x: 300, y: 300 }));
    fire(v.element, pointer('pointermove', { x: 304, y: 300 })); // inside the slop: no pan yet
    expect(v.getTransform().x).toBe(before.x);
    fire(v.element, pointer('pointermove', { x: 320, y: 300 }));
    fire(v.element, pointer('pointermove', { x: 340, y: 300 }));
    fire(v.element, pointer('pointerup', { x: 340, y: 300 }));
    expect(onTap).not.toHaveBeenCalled();
    expect(v.getTransform().x - before.x).toBe(40); // all of the finger's travel, none lost to the tap slop
  });

  it('a press held too long is not a tap', () => {
    const onTap = vi.fn();
    const v = mount({ onTap, tapMs: 50 });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1000);
      fire(v.element, pointer('pointerdown', { x: 300, y: 300 }));
      vi.setSystemTime(1500);
      fire(v.element, pointer('pointerup', { x: 300, y: 300 }));
    } finally {
      vi.useRealTimers();
    }
    expect(onTap).not.toHaveBeenCalled();
  });

  it('a lost pointer capture frees the pointer: the next tap is a tap, not half of a pinch', () => {
    const onTap = vi.fn();
    const v = mount({ onTap });
    fire(v.element, pointer('pointerdown', { id: 7, x: 300, y: 300 }));
    fire(v.element, pointer('lostpointercapture', { id: 7, x: 300, y: 300 }));
    fire(v.element, pointer('pointerdown', { id: 8, x: 10, y: 590 }));
    fire(v.element, pointer('pointerup', { id: 8, x: 10, y: 590 }));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('a trackpad pinch (a wheel with ctrl) zooms faster than a plain wheel of the same delta, and a line wheel more than a pixel one', () => {
    const v = mount();
    const zoomBy = (extra: Record<string, unknown>): number => {
      v.setTransform({ k: 1, x: 0, y: 0 });
      fire(v.element, Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { clientX: 400, clientY: 300, deltaY: -2 }, extra));
      return v.getTransform().k;
    };
    const plain = zoomBy({});
    expect(zoomBy({ ctrlKey: true })).toBeGreaterThan(plain);
    expect(zoomBy({ deltaMode: 1 })).toBeGreaterThan(plain);
  });

  it('a bad transform is refused', () => {
    const v = mount();
    const t = v.getTransform();
    v.setTransform({ k: 0, x: 0, y: 0 });
    v.setTransform({ k: Number.NaN, x: 0, y: 0 });
    expect(v.getTransform()).toEqual(t);
  });

  it('node position hints are used when no layout is given', () => {
    const g = demoGraph();
    g.nodes.forEach((n, i) => (n.position = { x: i * 50, y: 7 }));
    host = document.createElement('div');
    document.body.appendChild(host);
    view = createSvgGraph(host, g);
    expect(view.scene.nodes.map((n) => [n.x, n.y])).toEqual([[0, 7], [50, 7], [100, 7], [150, 7]]);
  });
});

describe('createSvgGraph: after a pinch', () => {
  it('the finger left pans from where it is, whichever finger lifts first: no jump', () => {
    for (const lifts of [2, 1]) {
      const v = mount();
      v.setTransform({ k: 1, x: 0, y: 0 });
      fire(v.element, pointer('pointerdown', { id: 1, x: 300, y: 300 }));
      fire(v.element, pointer('pointerdown', { id: 2, x: 400, y: 300 }));
      fire(v.element, pointer('pointermove', { id: 1, x: 150, y: 300 })); // a pinch before either finger moved far
      fire(v.element, pointer('pointerup', { id: lifts, x: lifts === 1 ? 150 : 400, y: 300 }));
      const left = lifts === 2 ? { id: 1, x: 150 } : { id: 2, x: 400 };
      const before = v.getTransform();
      fire(v.element, pointer('pointermove', { id: left.id, x: left.x + 7, y: 300 }));
      expect(v.getTransform().x - before.x).toBe(7); // by the finger's own 7 px, not by a distance from a stale start
      v.destroy();
      host.remove();
    }
  });

  it('a directed edge too short for a full head still shows a smaller one; a wheel notch with ctrl is bounded', () => {
    const v = mount({ layout: { algorithm: 'preset', positions: { a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, c: { x: 100, y: 100 }, d: { x: 0, y: 100 } } } });
    expect(v.element.querySelectorAll('polygon').length).toBe(3);
    const line = v.element.querySelector('[data-edge="e1"]')!;
    const poly = v.element.querySelectorAll('polygon')[0]!;
    const tip = poly.getAttribute('points')!.split(' ')[0]!;
    expect(Number(tip.split(',')[0])).toBeCloseTo(30 - 14, 6); // the rim of b
    expect(Number(line.getAttribute('x2'))).toBeLessThan(30 - 14); // the shaft stops short of the tip
    v.setTransform({ k: 1, x: 0, y: 0 });
    fire(v.element, Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { clientX: 400, clientY: 300, deltaY: -100, ctrlKey: true }));
    expect(v.getTransform().k).toBeLessThan(1.7);
  });
});
