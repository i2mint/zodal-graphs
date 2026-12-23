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

  it('reaches every node with PageDown and PageUp, also ones no arrow leads to', () => {
    // b and d sit on one spot: an arrow can lead to only one of them
    mount({ layout: { algorithm: 'preset', positions: { a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, d: { x: 50, y: 0 }, c: { x: 100, y: 0 } } } });
    node('a').focus();
    const seen = [focused()];
    for (let i = 0; i < 3; i++) {
      press('PageDown');
      seen.push(focused());
    }
    expect([...seen].sort()).toEqual(['a', 'b', 'c', 'd']);
    press('PageDown');
    expect(focused()).toBe(seen[3]); // the last one
    press('PageUp');
    expect(focused()).toBe(seen[2]);
  });

  it('takes the keys it uses, and leaves the others to the page', () => {
    mount();
    node('a').focus();
    expect(['ArrowRight', 'ArrowUp', 'Home', 'End', 'PageDown', ' ', 'Enter', '+', '-', '0'].filter((key) => !press(key).defaultPrevented)).toEqual([]);
    expect(['Tab', 'a', 'F5'].filter((key) => press(key).defaultPrevented)).toEqual([]);
    expect([{ metaKey: true }, { altKey: true }].filter((init) => press('ArrowLeft', init).defaultPrevented)).toEqual([]);
    const taken = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    taken.preventDefault();
    const onTap = vi.fn();
    view!.update(undefined, { onTap });
    document.activeElement!.dispatchEvent(taken);
    press('Enter', { repeat: true });
    expect(onTap).not.toHaveBeenCalled();
  });

  it('never takes the focus from the page', () => {
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    const v = mount();
    v.update(demoGraph());
    v.setSelection({ nodes: ['b'] });
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it('keeps the view where it was through a redraw', () => {
    const v = mount();
    node('a').focus();
    v.setTransform({ k: 1, x: -3000, y: -3000 });
    v.update(undefined, { edgeGap: 30 });
    expect(focused()).toBe('a');
    expect(v.getTransform()).toEqual({ k: 1, x: -3000, y: -3000 });
  });

  it('rings the focused node, big enough to see at any zoom, and takes the ring away', () => {
    const v = mount();
    const rings = () => [...v.element.querySelectorAll('.zg-focus circle')];
    node('a').focus();
    expect(rings()).toHaveLength(1);
    v.setTransform({ k: 0.05, x: 0, y: 0 });
    expect(Number(rings()[0]!.getAttribute('r')) * 0.05).toBeGreaterThanOrEqual(8);
    expect(rings()[0]!.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    v.setSelection({ nodes: ['a'] });
    v.setTransform({ k: 8, x: 0, y: 0 });
    const outline = Number(node('a').getAttribute('r')) + Number(node('a').getAttribute('stroke-width')) / 2;
    expect(Number(rings()[0]!.getAttribute('r')) * 8).toBeGreaterThanOrEqual(outline * 8 + 4);
    (node('a') as unknown as HTMLElement).blur();
    expect(rings()).toHaveLength(0);
  });

  const click = (id: string, detail: number) => node(id).dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));

  it('answers a click with no pointer behind it, once', () => {
    const onTap = vi.fn();
    const onSelect = vi.fn();
    mount({ onTap, onSelect });
    click('b', 0);
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith({ nodes: ['b'], edges: [] });
    click('b', 1);
    expect(onTap).toHaveBeenCalledTimes(1);
    view!.update(undefined, { keyboard: false });
    click('a', 0);
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('does not answer such a click again after a tap has', () => {
    const onTap = vi.fn();
    const v = mount({ onTap, selectMode: 'none' });
    const t = v.getTransform();
    const at = { pointerId: 1, clientX: t.x, clientY: t.y, button: 0, pointerType: 'touch' }; // node a is at 0,0
    for (const type of ['pointerdown', 'pointerup']) v.element.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), at));
    click('a', 0);
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('keeps the focus while the graph is empty', () => {
    const v = mount();
    node('c').focus();
    v.update({ ...demoGraph(), nodes: [], edges: [] });
    expect(document.activeElement).toBe(v.element);
    v.update(demoGraph());
    expect(focused()).not.toBeNull();
    expect(v.element.hasAttribute('tabindex')).toBe(false);
  });

  it('forgets the empty graph once the focus has gone elsewhere', () => {
    const v = mount();
    node('c').focus();
    v.update({ ...demoGraph(), nodes: [], edges: [] });
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    expect(v.element.hasAttribute('tabindex')).toBe(false);
    v.update(demoGraph());
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it('leaves the focus on the picture when the page put it there, whatever is drawn', () => {
    const v = mount();
    v.element.setAttribute('tabindex', '0');
    v.element.focus();
    v.update(undefined, { edgeGap: 30 });
    v.update({ ...demoGraph(), nodes: [], edges: [] });
    v.update(demoGraph());
    expect(document.activeElement).toBe(v.element);
    expect(v.element.getAttribute('tabindex')).toBe('0');
  });

  it('gives the picture the page’s own tabindex back once it no longer holds the focus for a node', () => {
    const v = mount();
    const empty = { ...demoGraph(), nodes: [], edges: [] };
    v.element.setAttribute('tabindex', '0');
    node('c').focus();
    v.update(empty);
    v.update(empty); // and drawn empty again
    expect(document.activeElement).toBe(v.element);
    v.update(demoGraph());
    expect(focused()).not.toBeNull();
    expect(v.element.getAttribute('tabindex')).toBe('0');
  });

  it('gives the focus back to a node also when the window lost it while the graph was empty', () => {
    const v = mount();
    node('c').focus();
    v.update({ ...demoGraph(), nodes: [], edges: [] });
    v.element.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); // the document's focus stays where it was
    expect(document.activeElement).toBe(v.element);
    v.update(demoGraph());
    expect(focused()).not.toBeNull();
  });

  it('answers a click with no pointer behind it on another node, however soon after a tap', () => {
    const onTap = vi.fn();
    const v = mount({ onTap, selectMode: 'none' });
    const t = v.getTransform();
    const at = { pointerId: 1, clientX: t.x, clientY: t.y, button: 0, pointerType: 'touch' }; // node a is at 0,0
    for (const type of ['pointerdown', 'pointerup']) v.element.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), at));
    click('b', 0);
    expect(onTap.mock.calls.map(([hit]) => hit.id)).toEqual(['a', 'b']);
  });

  it('answers one press once, also when the answer put another node there', () => {
    const onTap = vi.fn();
    const v = mount({ onTap, selectMode: 'none' });
    const t = v.getTransform();
    const at = { pointerId: 1, clientX: t.x, clientY: t.y, button: 0, pointerType: 'touch' };
    for (const type of ['pointerdown', 'pointerup']) v.element.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), at));
    node('b').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0, clientX: t.x, clientY: t.y }));
    expect(onTap.mock.calls.map(([hit]) => hit.id)).toEqual(['a']);
  });

  it('gives the page’s own tabindex back also when the picture is hidden, and leaves one that the page sets meanwhile', () => {
    const v = mount();
    const empty = { ...demoGraph(), nodes: [], edges: [] };
    v.element.setAttribute('tabindex', '0');
    node('c').focus();
    v.element.focus = () => {}; // a hidden element takes no focus
    v.update(empty);
    expect(v.element.getAttribute('tabindex')).toBe('0');
    const w = mount();
    node('c').focus();
    w.update(empty);
    w.element.setAttribute('tabindex', '0');
    w.update(demoGraph());
    expect(w.element.getAttribute('tabindex')).toBe('0');
  });

  it('leaves a picture the page itself made focusable as it was', () => {
    const v = mount({ keyboard: false });
    v.element.setAttribute('tabindex', '0');
    v.element.focus();
    v.update(undefined, { edgeGap: 30 });
    expect(v.element.getAttribute('tabindex')).toBe('0');
  });

  it('brings the view to the node that takes over from a removed one', () => {
    const v = mount({ autoFit: false });
    node('c').focus();
    v.setTransform({ k: 1, x: -3000, y: -3000 });
    const graph = demoGraph();
    v.update({ ...graph, nodes: graph.nodes.filter((n) => n.id !== 'c') });
    expect(focused()).not.toBeNull();
    expect(v.getTransform().x).toBeGreaterThan(-3000);
  });

  it('works inside a shadow root', () => {
    const shadowHost = document.body.appendChild(document.createElement('div'));
    const root = shadowHost.attachShadow({ mode: 'open' });
    const inside = root.appendChild(document.createElement('div'));
    const v = createSvgGraph(inside, demoGraph(), { layout });
    const at = (id: string) => v.element.querySelector<SVGElement>(`circle[data-node="${id}"]`)!;
    at('a').focus();
    root.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(root.activeElement).toBe(at('b'));
    v.destroy();
    shadowHost.remove();
  });

  it('takes the caller’s words for the graph and its nodes', () => {
    mount({ ariaLabel: 'Who knows whom', describe: (n) => `node ${n.id}` });
    expect(view!.element.getAttribute('aria-label')).toBe('Who knows whom');
    expect(node('a').getAttribute('aria-label')).toBe('node a');
    expect(view!.element.querySelector('.zg-labels')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('is a plain picture with keyboard off', () => {
    mount({ keyboard: false });
    expect(view!.element.getAttribute('role')).toBe('img');
    expect(node('a').getAttribute('tabindex')).toBeNull();
  });
});
