// @vitest-environment happy-dom
// The room a picture has, now or later, and what a tap and a key do when the graph is not what it was.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSvgGraph, type SvgGraphOptions, type SvgGraphView, type Transform } from '../src/index.js';
import { demoGraph, graphOf } from './fixture.js';

const own = window.ResizeObserver;
let view: SvgGraphView | undefined;
/** What the page gives the svg; happy-dom lays nothing out. */
let room = { width: 800, height: 600 };
/** The observers that watch something now, each with what a browser calls when a size changes. */
const watching = new Set<() => void>();
class FakeResizeObserver {
  private readonly call: () => void;
  constructor(callback: ResizeObserverCallback) {
    this.call = () => callback([], this as unknown as ResizeObserver);
  }
  observe(): void {
    watching.add(this.call);
  }
  disconnect(): void {
    watching.delete(this.call);
  }
}
function resize(width: number, height: number): void {
  room = { width, height };
  for (const call of [...watching]) call();
}
const rect = (width: number, height: number): DOMRect => ({ left: 0, top: 0, x: 0, y: 0, width, height, right: width, bottom: height, toJSON() {} }) as DOMRect;

beforeEach(() => {
  room = { width: 800, height: 600 };
  window.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockImplementation(() => rect(room.width, room.height));
});
afterEach(() => {
  view?.destroy();
  view = undefined;
  expect(watching.size).toBe(0); // nothing is left behind
  window.ResizeObserver = own;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount(graph = demoGraph(), options: SvgGraphOptions = {}): SvgGraphView {
  const host = document.createElement('div');
  document.body.appendChild(host);
  view = createSvgGraph(host, graph, options);
  return view;
}
const fitted = (width: number, height: number, graph = demoGraph()): Transform => {
  const before = room;
  room = { width, height };
  const host = document.createElement('div');
  const other = createSvgGraph(host, graph);
  const t = other.getTransform();
  other.destroy();
  room = before;
  return t;
};
const pointer = (type: string, x: number, y: number): Event => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, clientX: x, clientY: y, button: 0, pointerType: 'touch' });
function tap(id: string): void {
  const node = view!.scene.nodes.find((n) => n.id === id)!;
  const { k, x, y } = view!.getTransform();
  for (const type of ['pointerdown', 'pointerup']) view!.element.dispatchEvent(pointer(type, node.x * k + x, node.y * k + y));
}
const focusOn = (id: string): void => view!.element.querySelector<SVGElement>(`circle[data-node="${id}"]`)!.focus();
const press = (key: string): void => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

describe('the size of the picture', () => {
  it('is that of the svg, not of a container with padding around it', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.getBoundingClientRect = () => rect(1000, 900);
    room = { width: 400, height: 300 };
    view = createSvgGraph(host, demoGraph());
    expect(view.getTransform()).toEqual(fitted(400, 300));
  });

  it('is followed, from none on, until the view is moved', () => {
    room = { width: 0, height: 0 };
    const v = mount();
    const guessed = v.getTransform();
    resize(320, 0);
    expect(v.getTransform()).toEqual(guessed); // no size yet
    for (const [width, height] of [[320, 8], [320, 90], [320, 500], [900, 400]] as const) { // a panel opens, a phone is turned
      resize(width, height);
      expect(v.getTransform()).toEqual(fitted(width, height));
    }
    resize(0, 0); // hidden again
    expect(v.getTransform()).toEqual(fitted(900, 400));
    expect(watching.size).toBe(1);
  });

  const moves: [string, () => void][] = [
    ['setTransform', () => view!.setTransform({ k: 2, x: 3, y: 4 })],
    ['the wheel', () => view!.element.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { clientX: 9, clientY: 9, deltaY: -10 }))],
    ['a drag', () => ([['pointerdown', 0], ['pointermove', 50], ['pointerup', 50]] as const).forEach(([type, by]) => view!.element.dispatchEvent(pointer(type, 300 + by, 300)))],
    ['a key', () => (focusOn('a'), press('+'))],
  ];
  it.each(moves)('%s ends that, and fit() starts it again', (_, move) => {
    const v = mount();
    v.setTransform({ k: NaN, x: 0, y: 0 }); // refused: it is no move
    v.setSelection({ nodes: ['b'] });
    tap('a');
    expect(watching.size).toBe(1);
    move();
    const chosen = v.getTransform();
    expect(watching.size).toBe(0);
    resize(320, 500);
    expect(v.getTransform()).toEqual(chosen);
    v.fit();
    resize(400, 300);
    expect(v.getTransform()).toEqual(fitted(400, 300));
  });

  it('the focus does not end that, and stays in view', () => {
    room = { width: 60, height: 60 };
    const v = mount(demoGraph(), { minZoom: 1 }); // too small for it: a focus has to move the view
    const before = v.getTransform();
    focusOn('a');
    expect(v.getTransform()).not.toEqual(before);
    resize(150, 150);
    const { k, x, y } = v.getTransform();
    const node = v.scene.nodes.find((n) => n.id === 'a')!;
    for (const at of [node.x * k + x, node.y * k + y]) expect([at > 0, at < 150]).toEqual([true, true]);
    resize(900, 700);
    expect(v.getTransform()).toEqual(fitted(900, 700));
  });

  it('the node that the focus brought into view stays there when the focus goes to a panel that opens', () => {
    room = { width: 60, height: 60 };
    const v = mount(demoGraph(), { minZoom: 1 });
    focusOn('a');
    document.body.appendChild(document.createElement('input')).focus();
    resize(50, 60);
    const { k, x, y } = v.getTransform();
    const node = v.scene.nodes.find((n) => n.id === 'a')!;
    expect([node.x * k + x > 0, node.x * k + x < 50, node.y * k + y > 0, node.y * k + y < 60]).toEqual([true, true, true, true]);
  });

  it('fit() shows the whole graph and stays there, whatever has the focus', () => {
    room = { width: 60, height: 60 };
    const v = mount(demoGraph(), { minZoom: 1 });
    focusOn('a');
    press('+'); // the view is the user's now
    press('0');
    const whole = v.getTransform();
    resize(60, 60); // an observer calls once when it starts, with no change
    expect(v.getTransform()).toEqual(whole);
  });

  it('autoFit turned off ends that', () => {
    const v = mount();
    const before = v.getTransform();
    v.update(undefined, { autoFit: false });
    resize(320, 500);
    expect(v.getTransform()).toEqual(before);
    v.fit();
    v.update(undefined, { autoFit: false }); // still off: what fit() started goes on
    resize(400, 300);
    expect(v.getTransform()).toEqual(fitted(400, 300));
  });

  it('it is the last graph that is fitted, by one observer', () => {
    room = { width: 0, height: 0 };
    const v = mount();
    v.update(graphOf(['a', 'b'], [['a', 'b']]));
    v.fit();
    expect(watching.size).toBe(1);
    resize(320, 500);
    expect(v.getTransform()).toEqual(fitted(320, 500, graphOf(['a', 'b'], [['a', 'b']])));
  });

  it('a view that is not to be fitted is left alone, and a destroyed one starts nothing', () => {
    const v = mount(demoGraph(), { autoFit: false });
    expect(watching.size).toBe(0);
    v.destroy();
    v.fit();
    v.update(graphOf(['a']));
    expect(watching.size).toBe(0);
  });

  it('works where there is no observer', () => {
    window.ResizeObserver = undefined as unknown as typeof ResizeObserver;
    room = { width: 0, height: 0 };
    expect(Object.values(mount().getTransform()).every(Number.isFinite)).toBe(true);
  });
});

describe('what a tap selects', () => {
  const without = (id: string) => graphOf(['a', 'b', 'c', 'd'].filter((other) => other !== id));

  it('nothing, when the answer to the tap took the node away', () => {
    const onSelect = vi.fn();
    mount(demoGraph(), { onSelect, onTap: (hit) => hit?.id === 'c' && view!.update(without('c')) });
    tap('b');
    tap('c');
    expect(onSelect.mock.calls).toEqual([[{ nodes: ['b'], edges: [] }]]);
    expect(view!.getSelection().nodes).toEqual(['b']);
  });

  it('nothing, when the edge or the group that was tapped is gone', () => {
    const onSelect = vi.fn();
    const v = mount(demoGraph(), { onSelect, selected: { nodes: ['a'] }, groupBy: (n) => (n.type === 'person' ? 'people' : null), onTap: () => view!.update(graphOf(['a']), { groupBy: undefined }) });
    const at = (x: number, y: number): void => {
      const { k, x: left, y: top } = v.getTransform();
      for (const type of ['pointerdown', 'pointerup']) v.element.dispatchEvent(pointer(type, x * k + left, y * k + top));
    };
    const { box } = v.scene.groups[0]!;
    at(box.minX + 3, box.minY + 3);
    v.update(demoGraph());
    const edge = v.scene.edges.find((e) => e.id === 'e2')!;
    at((edge.x1 + edge.x2) / 2, (edge.y1 + edge.y2) / 2);
    expect(v.scene.nodes).toHaveLength(1); // both taps were answered
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('nothing either by the keyboard', () => {
    const onSelect = vi.fn();
    mount(demoGraph(), { onSelect, onTap: (hit) => hit?.id === 'c' && view!.update(without('c')) });
    focusOn('c');
    press('Enter');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('nothing once the view is destroyed', () => {
    const onSelect = vi.fn();
    mount(demoGraph(), { onSelect, onTap: () => view!.destroy() });
    tap('a');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('the node, when the answer redraws a graph that still has it', () => {
    mount(demoGraph(), { onTap: () => view!.update(without('d')) });
    tap('a');
    expect(view!.getSelection().nodes).toEqual(['a']);
  });

  it('a selected node that leaves the graph stays selected, for when it comes back', () => {
    mount();
    tap('c');
    view!.update(without('c'));
    expect(view!.getSelection().nodes).toEqual(['c']);
    view!.update(demoGraph());
    expect(view!.scene.nodes.filter((n) => n.selected).map((n) => n.id)).toEqual(['c']);
  });
});

describe('PageUp and PageDown', () => {
  it('pass a repeated id', () => {
    mount(graphOf(['a', 'b', 'b', 'c'], [['a', 'b'], ['b', 'c']]));
    focusOn('a');
    const walk = (key: string): (string | null)[] => [1, 2, 3].map(() => (press(key), document.activeElement!.getAttribute('data-node')));
    expect(walk('PageDown')).toEqual(['b', 'c', 'c']);
    expect(walk('PageUp')).toEqual(['b', 'a', 'a']);
  });
});
