/**
 * `@zodal/graph-svg` by keyboard in headless Chromium: real Tab and arrow presses, the browser's own
 * focus and its accessibility tree, which happy-dom has none of. What a screen reader says is not covered.
 */
import { afterEach, expect, it } from 'vitest';
import { cdp, userEvent } from '@vitest/browser/context';
import { nodeId, edgeId, type CanonicalGraph } from '@zodal/graph-core';
import { createSvgGraph, type SvgGraphView } from '@zodal/graph-svg';

const graph = (...ids: string[]): CanonicalGraph => ({
  directed: true, multigraph: false, graph: {},
  nodes: ids.map((id) => ({ id: nodeId(id), kind: 'entity', data: { label: `Node ${id}` } })),
  edges: ids.slice(1).map((id, i) => ({ id: edgeId(`${ids[i]}-${id}`), source: nodeId(ids[i]!), target: nodeId(id) })),
});
const layout = { algorithm: 'preset' as const, positions: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, c: { x: 100, y: 100 } } };

let view: SvgGraphView | undefined;
const host = (): HTMLElement => {
  document.body.innerHTML = '<button id="before">before</button><div id="host" style="width:400px;height:300px"></div><button id="after">after</button>';
  return document.getElementById('host')!;
};
const at = (): string | null | undefined => document.activeElement?.getAttribute('data-node') ?? document.activeElement?.id;
const rings = (): number => view!.element.querySelectorAll('.zg-focus circle').length;

afterEach(() => {
  view?.destroy();
  document.body.innerHTML = '';
});

it('is one Tab stop: in, along with the arrows, out, and back to where it was', async () => {
  view = createSvgGraph(host(), graph('a', 'b', 'c'), { layout });
  await userEvent.click(document.getElementById('before')!); // the frame has the browser's focus only once it is pressed
  await userEvent.keyboard('{Tab}');
  expect(at()).toBe('a');
  expect(rings()).toBe(1);
  await userEvent.keyboard('{ArrowRight}{ArrowDown}');
  expect(at()).toBe('c');
  await userEvent.keyboard('{Enter}');
  expect(view.getSelection().nodes).toEqual(['c']);
  expect(at()).toBe('c');
  await userEvent.keyboard('{Tab}');
  expect(at()).toBe('after');
  expect(rings()).toBe(0);
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  expect(at()).toBe('c');
});

it('without the keyboard, Tab passes it by', async () => {
  view = createSvgGraph(host(), graph('a', 'b', 'c'), { layout, keyboard: false });
  await userEvent.click(document.getElementById('before')!);
  await userEvent.keyboard('{Tab}');
  expect(at()).toBe('after');
});

it('a click selects once and draws no ring', async () => {
  const taps: unknown[] = [];
  view = createSvgGraph(host(), graph('a', 'b', 'c'), { layout, onTap: (hit) => taps.push(hit) });
  await userEvent.click(view.element.querySelector('circle[data-node="b"]')!);
  expect(taps).toEqual([{ kind: 'node', id: 'b' }]);
  expect(view.getSelection().nodes).toEqual(['b']);
  expect(rings()).toBe(0);
});

it('keeps the focus while the graph is empty, and gives the page its tabindex back', async () => {
  view = createSvgGraph(host(), graph('a', 'b', 'c'), { layout });
  view.element.setAttribute('tabindex', '0');
  await userEvent.click(document.getElementById('before')!); // the frame has the browser's focus only once it is pressed
  await userEvent.keyboard('{Tab}{Tab}{ArrowRight}');
  expect(at()).toBe('b');
  view.update(graph());
  expect(document.activeElement).toBe(view.element);
  view.update(graph('a', 'b', 'c'));
  expect(at()).toBe('a'); // the first one: an empty graph has nothing to remember
  expect(view.element.getAttribute('tabindex')).toBe('0');
});

it('the browser tells assistive tools of a named group of named buttons', async () => {
  view = createSvgGraph(host(), graph('a', 'b', 'c'), { layout, ariaLabel: 'Three nodes' });
  view.setSelection({ nodes: ['b'] });
  type Ax = { nodes: { ignored: boolean; role?: { value: string }; name?: { value: string }; properties?: { name: string; value: { value: unknown } }[] }[] };
  const send = (cdp() as unknown as { send: (method: string, params?: object) => Promise<unknown> }).send;
  const { frameTree } = (await send('Page.getFrameTree')) as { frameTree: { childFrames?: { frame: { id: string } }[] } };
  const trees = await Promise.all((frameTree.childFrames ?? []).map(({ frame }) => send('Accessibility.getFullAXTree', { frameId: frame.id }) as Promise<Ax>));
  const seen = trees.flatMap((tree) => tree.nodes).filter((n) => !n.ignored);
  expect(seen.filter((n) => n.role?.value === 'group').map((n) => n.name?.value)).toContain('Three nodes');
  const buttons = seen.filter((n) => /^(toggle)?button$/i.test(n.role?.value ?? '') && n.name?.value.startsWith('Node'));
  expect(buttons.map((n) => n.name!.value)).toEqual(['Node a. To Node b.', 'Node b. To Node c. From Node a.', 'Node c. From Node b.']);
  expect(buttons.map((n) => n.properties?.find((p) => p.name === 'pressed')?.value.value)).toEqual(['false', 'true', 'false']);
  expect(seen.some((n) => n.role?.value === 'StaticText' && n.name?.value === 'Node a')).toBe(false); // the drawn label is not said again
});
