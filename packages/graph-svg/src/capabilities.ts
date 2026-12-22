/**
 * The SVG renderer's honest self-description, typed by `@zodal/graph-core` only (no registry
 * import, so the one-file build stays small). A registry entry for `@zodal/graph-ui` can be built
 * from it by the host.
 */

import type { RendererCapabilities } from '@zodal/graph-core';

export const svgCapabilities: RendererCapabilities = {
  renderer: 'svg',
  typedPorts: false, // nodes are circles; ports are not drawn
  validatesConnections: false,
  editing: false,
  compoundNodes: true, // `groupBy` draws a box around a group's nodes
  directed: true,
  undirected: true,
  multigraph: true, // parallel edges bow apart, loops nest at the upper right of their node
  provenanceOverlay: false, // style hooks can colour by overlay, but no overlay is built in yet
  watchesValues: false,
  intervals: false,
  traversalOverlays: [],
  views: ['node-link'],
  maxComfortableNodes: 800, // one DOM element per node and edge
  layoutEngines: ['layered', 'force', 'radial', 'swimlane', 'circular', 'preset'],
  rendering: 'svg',
  side: 'client',
};
