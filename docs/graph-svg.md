# A renderer that needs no framework (`@zodal/graph-svg`)

Design note for [i2mint/zodal-graphs#69](https://github.com/i2mint/zodal-graphs/issues/69).

## The need

Every renderer here needs React (sigma through React, React Flow, the table, the timeline), and none ships a prebuilt single-file bundle. A page that must be one self-contained file with no build step (a report rendered by a Python tool, for example) can use the canonical model as its data shape and nothing else, so it has to bring its own renderer. A consumer with 150 to 600 nodes in about eight types, switchable layouts and touch, ended up inlining a vendored Cytoscape.js.

## The decision

One new package, `@zodal/graph-svg`, in three layers with a seam at each:

1. **Scene** (`scene.ts`, pure): the canonical graph, positions and style become plain shapes (circles, lines and curves pulled back to the node rims, group boxes, labels). Positions come from `@zodal/graph-layout`, or from the caller node by node. Style is a default (a colour per node `type`) that `nodeStyle` / `edgeStyle` / `groupBy` hooks override. No DOM, so it tests in node and a canvas or server renderer can draw the same scene.
2. **Transform and hit test** (`transform.ts`, `hit.ts`, pure): `{ k, x, y }` with `zoomAt` (the point under the pointer stays fixed), `fitTransform`, and `hitTest` (node, then edge, then group, with a touch reach).
3. **DOM** (`gestures.ts`, `view.ts`): one `<svg>`; pan, pinch, wheel and tap on pointer events; `createSvgGraph` returns `update`, `fit`, `setSelection`, `destroy`. Panning and zooming change one `transform` attribute; the scene is rebuilt only when the graph, the options or the selection change.

Why SVG and not canvas: text stays text (selectable, crisp, translatable), a tap can be a real DOM target later, and a few hundred elements is cheap. The honest limit is about 800 nodes (`svgCapabilities.maxComfortableNodes`); beyond that `@zodal/graph-sigma` is the renderer, and the scene is the part a canvas renderer would reuse.

The one-file build is a second tsup target: an IIFE with the global `ZodalGraphSvg` and `noExternal: [/^@zodal\//]`, so `@zodal/graph-layout` and what it needs are inside (about 30 kB minified; the packages it draws from declare `sideEffects: false`, without which Zod comes along and makes it 350 kB). A test runs the built file as a plain script and draws a laid-out graph.

Dependencies: `@zodal/graph-core` (types) and `@zodal/graph-layout`. No dependency on `@zodal/graph-ui` or any other renderer (satellites do not depend on each other); a registry entry is for the host to build from `svgCapabilities`.

## Parallel edges and loops

`curve.ts` (pure) gives an edge its course: two ends and the control points between them, none for a straight line, one for a bow, two for a loop. Edges between the same two nodes are counted together whatever their direction, so `a → b` and `b → a` part too, and are spread evenly around the straight line: with an odd number one stays straight. The gap (`edgeGap`) shrinks when many edges join two near nodes, so a bundle is never wider than the nodes are apart. The hit test and the bounds read the same course as a polyline, so an edge is tapped where it is drawn, and `fit` keeps it in view. A node wins over an edge within the finger's reach of its rim, so on a graph zoomed far out a small loop can only be tapped after zooming in.

## The fit

`fit` shows the shapes and the text. `label.ts` (pure) has the place of the names and estimates their width from the number of characters: measuring them needs a page that is laid out, which a hidden tab or a server does not have. Names count only as far as `labelMinZoom`, the zoom that hides them: one very long name does not shrink the graph to nothing, and is shown in part instead. Group titles are drawn at every zoom, so they count as far as `minZoom`: a very long one can shrink the graph until the names are hidden. The scale a fit chooses stops at 1.5, apart from `maxZoom`, which is the user's limit. `Scene.bounds` stays the box of the shapes alone.

The view keeps the places that the layout gave, and builds every scene from them until the graph or a layout option changes: a tap redraws, and an engine that starts at random would otherwise move every node under the finger.

A fit holds while the picture changes size, until the user or the page moves the view. Fitting only once, at the first size, is not enough: a panel that opens with an animation is a few pixels high at first.

## Data with holes

A style hook or a position is read field by field: `undefined`, `null` and numbers that cannot be drawn leave the default, or the next source of a position. One incomplete record costs its own size or place, and the rest of the picture stays as it is: among nodes placed by their own `position`, one that has no usable one goes below the others, clear of nodes of an ordinary size. (A node with no `position` at all is something else: then the layout runs, for every node.)

## Not in this slice

- **Crossing reduction** in the layered layout (`hierarchical`, `dagre` and `elk` map to one pass that keeps declaration order within a rank), and groups within groups. With `groupBy`, the layered and force layouts place each group on its own and then the groups as boxes; `radial`, `swimlane` and `circular` ignore groups, so there a group's box can cover other nodes.
- Ports, editing.
- **Overlay styling** from `@zodal/graph-compute` (roles to colours): today a host passes `nodeStyle` / `edgeStyle`; sigma has the same mapping in its headless entry, which belongs in a shared place.
- A **registry entry** for `@zodal/graph-ui`.
