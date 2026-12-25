# @zodal/graph-svg

A renderer for [zodal-graphs](../../README.md) that needs no framework: plain-DOM SVG with pan, pinch-zoom, tap, labels and compound groups, laid out by [`@zodal/graph-layout`](../graph-layout). For a page that must be one self-contained file (a report a Python tool renders, say), there is a one-file build with the layouts inside.

```ts
import { createSvgGraph } from '@zodal/graph-svg';

const view = createSvgGraph(document.getElementById('graph')!, graph, {
  layout: { algorithm: 'hierarchical', direction: 'LR' },   // any @zodal/graph-layout algorithm, or your own `positions`
  groupBy: (node) => (node.data as { team?: string }).team,  // a box around each group
  onTap: (hit) => console.log(hit),                          // { kind: 'node' | 'edge' | 'group', id } or null
  onSelect: (selection) => console.log(selection),            // { nodes: [...], edges: [...] }, the shape of GraphSelection
});
view.update(nextGraph);      // redraws and refits
view.setSelection({ nodes: ['a'] });  // tells onSelect too, if that is a change
view.destroy();
```

No build step, one file:

```html
<div id="graph" style="height: 480px"></div>
<script src="zodal-graph-svg.iife.js"></script>
<script>
  const graph = { directed: true, multigraph: false, graph: {}, nodes: [/* canonical nodes */], edges: [/* canonical edges */] };
  ZodalGraphSvg.createSvgGraph(document.getElementById('graph'), graph);
</script>
```

The file is `dist/zodal-graph-svg.iife.js` (about 30 kB, minified, the layouts included; also at `@zodal/graph-svg/iife`).

## What it does, and does not

| | |
|---|---|
| Pan, pinch, wheel zoom, tap | Pointer events (a mouse, a pen and a finger are one path); a tap has a finger-sized reach (`touchRadius`) |
| Fit | On creation, on a new graph, and with `fit()`: the whole graph with its names and group titles, at most at 1.5 times its size, so that a graph of two nodes is not blown up. The width of a name is estimated from its length. Names never shrink the graph below `labelMinZoom`: of one too long for the picture, a part is shown. A title too long for `minZoom` is left out too, and a long one can shrink the graph until the names are hidden. (With `labelMinZoom` above 1.5, a fit shows no names, unless `minZoom` is as high.) `padding` is the room around it, at most a quarter of the picture on each side. Unless `minZoom` is set, a fit goes as far out as the shapes need, and the user can zoom out to 0.05 or to that. A fitted graph stays fitted when the picture changes size (a hidden tab is shown, a panel opens, a phone is turned), until the user or `setTransform` moves the view. Where a tap or a hover opens a panel beside the graph, that would move the graph under the pointer: `view.setTransform(view.getTransform())` keeps a fitted view as it is |
| Labels | Text under each node, hidden below `labelMinZoom` to declutter |
| Selection | `onSelect` hears every change, by a tap, a key or `setSelection`, and nothing when the selection stays the same. Two views can therefore mirror each other: `onSelect: (s) => other.setSelection(s)` in both. An id that is not in the graph is kept, so a selected node that is filtered out is selected when it comes back; to forget it, pass what is left to `setSelection` |
| Keyboard, screen reader | One Tab stop; arrows move to the node that way, PageUp/PageDown through all of them, Home/End to the first and last, Enter or Space taps, Escape clears the selection, `+` `-` `0` zoom and fit. Each node is a button named with what it is joined to (`ariaLabel`, `describe` to change the words; `keyboard: false` for a plain picture). Edges are reached through their nodes, not one by one |
| Compound groups | `groupBy` draws a labelled box around each group's nodes |
| Parallel edges, loops | Edges between the same two nodes bow apart (`edgeGap`), each with its own arrowhead and its own reach for a tap; an edge from a node to itself is a loop at its upper right |
| Style | A colour per node `type`; override per node and edge with `nodeStyle` / `edgeStyle`, where a missing value or a `NaN` size leaves the default (`label: ''` is no label); selection and dashed edges built in |
| Layouts | Those of `@zodal/graph-layout`: layered, force, radial, swimlane, circular, preset. With `groupBy`, the layered and force layouts keep each group's nodes together. The layout runs when `update` is given a graph or a changed layout option (`layout`, `layoutOptions`, `positions`, `groupBy`), or nothing at all (after changing the graph in place), not for a selection or a style. A new object counts as changed, so keep `layoutOptions` and the like in a constant. After switching the layout, call `fit()` |
| Scale | One DOM element per node and edge: interaction stays quick to about 800 nodes (`svgCapabilities`), but readability is the limit sooner (a fitted 600-node graph has nodes under a pixel wide: group, filter or zoom). For more, use `@zodal/graph-sigma` |
| Positions | `positions` from the caller win, then the layout; with no `layout` option and a `position` on every node, those hints are used. A position that is not two finite numbers counts as not given; among hints, that node goes below the others (with no usable one at all, the layout runs) |
| Not yet | Ports, editing, overlay styling from `@zodal/graph-compute` (use `nodeStyle`), a registry entry for `@zodal/graph-ui` |

`@zodal/graph-svg/headless` has the DOM-free half: `buildScene` (the graph, positions and style as plain shapes), the view transform (`zoomAt`, `fitTransform`, ...) and `hitTest`. A canvas or a server-side renderer can draw the same scene. Design notes: [`docs/graph-svg.md`](../../docs/graph-svg.md).
