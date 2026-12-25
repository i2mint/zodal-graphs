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
