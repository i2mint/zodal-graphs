# @zodal/graph-layout

Computes where the nodes of a graph go: it takes a graph and the name of a layout, and returns `{ x, y }` for each node. It draws nothing, so any renderer can use the positions.

```bash
npm i @zodal/graph-layout @zodal/graph-core
```

```ts
import { edgeId, nodeId, type CanonicalGraph } from '@zodal/graph-core';
import { layout } from '@zodal/graph-layout';

const graph: CanonicalGraph = {
  directed: true,
  multigraph: false,
  graph: {},
  nodes: ['load', 'clean', 'plot'].map((id) => ({ id: nodeId(id), kind: 'entity' })),
  edges: [
    { id: edgeId('e1'), source: nodeId('load'), target: nodeId('clean') },
    { id: edgeId('e2'), source: nodeId('clean'), target: nodeId('plot') },
  ],
};

const positions = layout(graph, { algorithm: 'hierarchical', direction: 'LR' }, { rankSep: 100 });
console.log(positions['plot']); // { x: 200, y: 0 }
```

| `algorithm` | Places the nodes |
|---|---|
| `hierarchical` | in ranks, along the edges |
| `force` | by attraction and repulsion |
| `radial` | in rings around the nodes in `focus`, `rankSep` apart or more: a ring grows until its nodes are `nodeSep` apart |
| `swimlane` | in lanes, by the node's type or `rankBy` |
| `circular` | on a circle |
| `preset` | where `positions` says |

`groupBy` keeps the nodes of a group together (`hierarchical` and `force`). `applyLayout` returns the layout with its `positions` filled in, to store or to give to a renderer.

Part of the [zodal-graphs](https://github.com/i2mint/zodal-graphs) ecosystem.
