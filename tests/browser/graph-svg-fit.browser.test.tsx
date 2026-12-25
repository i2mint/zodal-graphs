/**
 * What `@zodal/graph-svg` fits into the picture, measured in headless Chromium: the names are drawn in
 * the page's own font there, while the fit only estimates how wide they are.
 */
import { afterEach, expect, it } from 'vitest';
import { userEvent } from '@vitest/browser/context';
import { nodeId, edgeId, type CanonicalGraph } from '@zodal/graph-core';
import { createSvgGraph, type SvgGraphView } from '@zodal/graph-svg';

const chain = (...names: string[]): CanonicalGraph => ({
  directed: true, multigraph: false, graph: {},
  nodes: names.map((name, i) => ({ id: nodeId(`n${i}`), kind: 'entity', data: { name } })),
  edges: names.slice(1).map((_, i) => ({ id: edgeId(`e${i}`), source: nodeId(`n${i}`), target: nodeId(`n${i + 1}`) })),
});
const views: SvgGraphView[] = [];
function mount(style: string, ...[graph, options]: [CanonicalGraph, Parameters<typeof createSvgGraph>[2]?]): SvgGraphView {
  const host = document.createElement('div');
  host.style.cssText = style;
  document.body.appendChild(host);
  const view = createSvgGraph(host, graph, options);
  views.push(view);
  return view;
}
/** The drawn things that reach outside the picture. */
function cut(view: SvgGraphView): string[] {
  const box = view.element.getBoundingClientRect();
  return [...view.element.querySelectorAll('.zg-labels text, .zg-nodes circle, .zg-groups text')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom;
  }).map((el) => el.textContent || el.getAttribute('data-node')!);
}

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  document.body.innerHTML = '';
});

it('shows every name of a small graph whole, in the usual fonts', () => {
  const names = ['Customer accounts service', 'PAYMENTS RECONCILIATION', 'Orders', '顧客口座管理サービス'];
  for (const font of ['serif', 'sans-serif', 'monospace', 'system-ui']) {
    for (const direction of ['LR', 'TB'] as const) {
      for (let n = 1; n <= names.length; n++) {
        const graph = chain(...names.slice(0, n).reverse());
        const view = mount(`width:800px;height:480px;font-family:${font}`, graph, { layout: { algorithm: 'hierarchical', direction }, groupBy: () => 'All of the services of the shop' });
        expect([font, direction, n, cut(view)]).toEqual([font, direction, n, []]);
      }
    }
  }
});

it('one incomplete record leaves the graph fitted and working', async () => {
  const graph = chain('a', 'b', 'c');
  graph.nodes.forEach((node, i) => (node.data = i === 2 ? {} : { size: 4 + i }));
  const view = mount('width:600px;height:300px', graph, { nodeStyle: (n) => ({ r: 4 * Math.sqrt((n.data as { size: number }).size) }) });
  expect(cut(view)).toEqual([]);
  await userEvent.click(view.element.querySelector('circle[data-node="n1"]')!);
  expect(view.getSelection().nodes).toEqual(['n1']);
});

it('a click in one of two linked views selects in both, once', async () => {
  const calls: string[] = [];
  const one = mount('width:400px;height:300px', chain('a', 'b'), { onSelect: (s) => (calls.push('one'), two.setSelection(s)) });
  const two: SvgGraphView = mount('width:400px;height:300px', chain('a', 'b'), { onSelect: (s) => (calls.push('two'), one.setSelection(s)) });
  await userEvent.click(one.element.querySelector('circle[data-node="n0"]')!);
  expect(calls).toEqual(['one', 'two']);
  expect(two.getSelection().nodes).toEqual(['n0']);
});

const LR = { layout: { algorithm: 'hierarchical', direction: 'LR' } } as const;
const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => setTimeout(done)));

it('fits what is inside the padding of its container', () => {
  expect(cut(mount('width:800px;height:400px;padding:40px;border:1px solid;box-sizing:border-box', chain('a', 'b', 'c', 'd', 'e', 'f'), LR))).toEqual([]);
});

it('a graph made in a hidden tab, or before it is on the page, is fitted when it is seen, and until the view is moved', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `n${i}`);
  const shown = { ...LR, labelMinZoom: 0 }; // small as they are here
  const hidden = mount('display:none;width:375px;height:400px', chain(...names), shown);
  const host = document.createElement('div');
  host.style.cssText = 'width:375px;height:400px';
  const detached = createSvgGraph(host, chain(...names), shown);
  views.push(detached);
  await frame();
  const tab = hidden.element.parentElement!;
  tab.style.display = 'block';
  document.body.appendChild(host);
  await frame();
  expect([cut(hidden), cut(detached)]).toEqual([[], []]);
  expect(hidden.getTransform()).toEqual(detached.getTransform());
  tab.style.width = '300px';
  await frame();
  expect(cut(hidden)).toEqual([]);
  hidden.setTransform({ k: 1, x: 5, y: 5 });
  tab.style.width = '500px';
  await frame();
  expect(hidden.getTransform()).toEqual({ k: 1, x: 5, y: 5 });
});

it('a graph in a panel that opens with an animation is fitted to the open panel', async () => {
  const view = mount('width:800px;height:0;overflow:hidden;transition:height .15s', chain('a', 'b', 'c', 'd', 'e', 'f'), LR);
  const panel = view.element.parentElement!;
  await frame();
  const opened = new Promise((done) => panel.addEventListener('transitionend', done, { once: true }));
  panel.style.height = '400px';
  await opened;
  await frame();
  const { width } = view.element.querySelector('.zg-nodes')!.getBoundingClientRect();
  expect([cut(view), width > 700]).toEqual([[], true]);
});

/** The transform that a fit gives now, which is the right one for a view that has followed its picture. */
function refitted(view: SvgGraphView): ReturnType<SvgGraphView['getTransform']> {
  view.fit();
  return view.getTransform();
}

it('a panel that opens with a CSS scale is fitted to its own size', async () => {
  for (const scale of [0, 0.5]) {
    const view = mount(`width:600px;height:400px;transform:scale(${scale})`, chain('a', 'b', 'c', 'd', 'e', 'f'), LR);
    await frame();
    view.element.parentElement!.style.transform = '';
    await frame();
    const { k } = view.getTransform();
    expect([cut(view), k]).toEqual([[], refitted(view).k]);
  }
});

it('a graph in a dialog that is opened with the keyboard gets the focus and is still fitted', async () => {
  document.body.innerHTML = '<button>open</button><dialog><div style="width:500px;height:300px"></div></dialog>';
  const dialog = document.querySelector('dialog')!;
  const view = createSvgGraph(dialog.firstElementChild as HTMLElement, chain('a', 'b', 'c', 'd', 'e', 'f'), LR);
  views.push(view);
  const button = document.querySelector('button')!;
  button.addEventListener('click', () => dialog.showModal());
  await frame();
  button.focus();
  await userEvent.keyboard('{Enter}');
  await frame();
  expect(view.element.contains(document.activeElement)).toBe(true);
  const { k } = view.getTransform();
  expect([cut(view), k]).toEqual([[], refitted(view).k]);
});
