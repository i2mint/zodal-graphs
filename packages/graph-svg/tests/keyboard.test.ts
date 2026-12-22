// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildScene, createSvgGraph, linksOf, nodeToward, type SvgGraphView } from '../src/index.js';
import { demoGraph } from './fixture.js';

// a at the top left, b right of it, c below b, d below a
const layout = { algorithm: 'preset' as const, positions: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 100, y: 100 }, d: { x: 0, y: 100 } } };

let view: SvgGraphView | undefined;
let host: HTMLElement;

function mount(options: Parameters<typeof createSvgGraph>[2] = {}): SvgGraphView {
  host = document.createElement('div');
  document.body.appendChild(host);
  host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} }) as DOMRect;
  view = createSvgGraph(host, demoGraph(), { layout, ...options });
  return view;
}
const node = (id: string): SVGElement => view!.element.querySelector<SVGElement>(`circle[data-node="${id}"]`)!;
const focused = (): string | null => document.activeElement?.getAttribute('data-node') ?? null;
const press = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  document.activeElement!.dispatchEvent(event);
  return event;
};

afterEach(() => {
  view?.destroy();
  host?.remove();
  view = undefined;
});

describe('the pure half', () => {
  const scene = buildScene(demoGraph(), { layout });

  it('leads an arrow to the nearest node that way, and nowhere at the edge', () => {
    expect([nodeToward(scene, 'a', 'right')?.id, nodeToward(scene, 'a', 'down')?.id, nodeToward(scene, 'a', 'left'), nodeToward(scene, 'nowhere', 'up')]).toEqual(['b', 'd', undefined, undefined]);
  });

  it('names what a node is joined to, by direction', () => {
    expect(linksOf(scene, 'b')).toEqual({ to: ['Cairo'], from: ['Ada'], with: [] });
  });
});

describe('the keyboard', () => {
  it('has one Tab stop, and names every node with its links', () => {
    mount();
    expect([...view!.element.querySelectorAll('circle[data-node]')].map((c) => c.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
    expect(node('a').getAttribute('aria-label')).toBe('Ada. To Bo, Drum.');
    expect(node('b').getAttribute('role')).toBe('button');
    expect(view!.element.getAttribute('role')).toBe('group');
    expect(view!.element.getAttribute('aria-label')).toBe('Graph of 4 nodes and 3 edges');
  });

  it('moves with the arrows, Home and End, and takes the Tab stop along', () => {
    mount();
    node('a').focus();
    press('ArrowRight');
    expect(focused()).toBe('b');
    press('ArrowDown');
    expect(focused()).toBe('c');
    expect(node('c').getAttribute('tabindex')).toBe('0');
    expect(node('a').getAttribute('tabindex')).toBe('-1');
    press('ArrowDown');
    expect(focused()).toBe('c'); // nothing further down
    press('Home');
    expect(focused()).toBe('a');
    press('End');
    expect(focused()).toBe('c');
  });

  it('selects with Enter and Space as a tap does, keeps the focus, and clears with Escape', () => {
    const onTap = vi.fn();
    const onSelect = vi.fn();
    mount({ onTap, onSelect });
    node('b').focus();
    press('Enter');
    expect(onTap).toHaveBeenCalledWith({ kind: 'node', id: 'b' }, expect.anything());
    expect(onSelect).toHaveBeenLastCalledWith({ nodes: ['b'], edges: [] });
    expect(focused()).toBe('b');
    expect(node('b').getAttribute('aria-pressed')).toBe('true');
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(onSelect).toHaveBeenLastCalledWith({ nodes: [], edges: [] });
    expect(press('Escape').defaultPrevented).toBe(false); // with nothing selected it is the page's
  });

  it('zooms and fits, and leaves the browser its own shortcuts', () => {
    const v = mount();
    node('a').focus();
    const fitted = v.getTransform().k;
    press('-');
    expect(v.getTransform().k).toBeCloseTo(fitted / 1.25);
    press('0');
    expect(v.getTransform().k).toBeCloseTo(fitted);
    expect(press('+', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(v.getTransform().k).toBeCloseTo(fitted);
  });

  it('pans to a node the arrows reach off the screen', () => {
    const v = mount();
    node('a').focus();
    v.setTransform({ k: 4, x: 700, y: 100 }); // b is past the right edge
    press('ArrowRight');
    const at = 100 * v.getTransform().k + v.getTransform().x;
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(800);
  });

  it('keeps the focus through a redraw', () => {
    const v = mount();
    node('c').focus();
    v.update(undefined, { edgeGap: 30 });
    expect(focused()).toBe('c');
    const graph = demoGraph();
    v.update({ ...graph, nodes: graph.nodes.filter((n) => n.id !== 'c') });
    expect(focused()).not.toBeNull();
  });

  it('is a plain picture with keyboard off', () => {
    mount({ keyboard: false });
    expect(view!.element.getAttribute('role')).toBe('img');
    expect(node('a').getAttribute('tabindex')).toBeNull();
  });
});
