/**
 * The scene of a graph: the canonical graph plus positions plus style, turned into plain shapes
 * (circles, lines, boxes, labels) with no DOM. `buildScene` is pure, so what a page will show can
 * be checked in node, and a canvas or a server-side renderer could draw the same scene.
 *
 * Positions come from `@zodal/graph-layout` (the graph's `GraphLayout` hint), or from the caller.
 * Style is a default (a categorical colour per node `type`) that the caller's `nodeStyle` /
 * `edgeStyle` hooks override per element; `groupBy` adds compound boxes around the nodes it names.
 */

import type { CanonicalGraph, GraphEdge, GraphLayout, GraphNode } from '@zodal/graph-core';
import { layout as computeLayout, type LayoutOptions, type Positions } from '@zodal/graph-layout';
import { boundsOf, type Box } from './transform.js';

export interface NodeStyle {
  /** Radius in graph units. */
  r: number;
  fill: string;
  stroke: string;
  /** The text under the node; `''` for none. */
  label: string;
  /** 0 to 1. */
  opacity: number;
}

export interface EdgeStyle {
  stroke: string;
  /** Stroke width in graph units. */
  width: number;
  opacity: number;
  dashed: boolean;
}

export interface GroupStyle {
  fill: string;
  stroke: string;
}

/** What is selected, by kind (node ids and edge ids are separate namespaces; this is `GraphSelection` without its name). */
export interface SelectionSets {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

export interface StyleContext {
  graph: CanonicalGraph;
  selected: SelectionSets;
}

export interface SceneOptions {
  /** The layout hint; default a layered layout. Ignored for the nodes `positions` places. */
  layout?: GraphLayout;
  /** Options of the layout engine (separations, focus, rank). */
  layoutOptions?: LayoutOptions;
  /** Positions the caller has already (override the layout, node by node). */
  positions?: Positions;
  /** Per-node style over the defaults. */
  nodeStyle?: (node: GraphNode, ctx: StyleContext) => Partial<NodeStyle> | void;
  /** Per-edge style over the defaults. */
  edgeStyle?: (edge: GraphEdge, ctx: StyleContext) => Partial<EdgeStyle> | void;
  /** The text of a node; default its `data.label`, `data.name`, else its id. */
  label?: (node: GraphNode) => string;
  /** The compound group a node belongs to (a box is drawn around each group's nodes), or nothing. */
  groupBy?: (node: GraphNode) => string | null | undefined;
  /** Style of a group box, by group name. */
  groupStyle?: (name: string) => Partial<GroupStyle> | void;
  /** What is drawn as selected (the shape of `GraphSelection`). */
  selected?: { nodes?: Iterable<string>; edges?: Iterable<string> };
  /** The colours of the default categorical palette, by node `type` in order of first appearance. */
  palette?: readonly string[];
}

export interface SceneNode extends NodeStyle {
  id: string;
  type?: string;
  x: number;
  y: number;
  selected: boolean;
}

export interface SceneEdge extends EdgeStyle {
  id: string;
  source: string;
  target: string;
  directed: boolean;
  /** The two ends, already pulled back to the rim of each node. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  selected: boolean;
}

export interface SceneGroup extends GroupStyle {
  name: string;
  box: Box;
  members: string[];
}

export interface Scene {
  nodes: SceneNode[];
  edges: SceneEdge[];
  groups: SceneGroup[];
  /** Everything's bounding box, or `null` for an empty graph. */
  bounds: Box | null;
}

/** The default categorical palette (readable on white and on dark). */
export const DEFAULT_PALETTE: readonly string[] = ['#4c78a8', '#f58518', '#54a24b', '#e45756', '#72b7b2', '#b279a2', '#9d755d', '#bab0ac'];

const DEFAULT_NODE_RADIUS = 14;
const GROUP_PADDING = 22;
const DEFAULT_GROUP_FILL = 'rgba(120, 120, 140, 0.08)';
const DEFAULT_GROUP_STROKE = 'rgba(120, 120, 140, 0.45)';
const DEFAULT_EDGE_STROKE = '#868e96';
const DEFAULT_SELECTED_STROKE = '#111';
const DEFAULT_LAYOUT: GraphLayout = { algorithm: 'hierarchical', direction: 'TB' };

/** `data.label`, `data.name` or the id. */
export function defaultLabel(node: GraphNode): string {
  const data = node.data as { label?: unknown; name?: unknown } | undefined;
  const text = data?.label ?? data?.name;
  return typeof text === 'string' || typeof text === 'number' ? String(text) : String(node.id);
}

/**
 * Positions for every node: the caller's `positions`, then the layout's, then the node's own `position` hint, else the origin.
 * With no `layout` option and a `position` on every node, the nodes' hints are used and no layout runs.
 */
export function placeNodes(graph: CanonicalGraph, options: SceneOptions = {}): Positions {
  if (!options.layout && graph.nodes.length > 0 && graph.nodes.every((n) => n.position)) {
    return Object.fromEntries(graph.nodes.map((n) => [String(n.id), options.positions?.[String(n.id)] ?? n.position!]));
  }
  // the layout engine reads a dangling edge as a broken graph: give it only the edges whose ends exist
  const ids = new Set(graph.nodes.map((n) => String(n.id)));
  const whole = graph.edges.every((e) => ids.has(String(e.source)) && ids.has(String(e.target)));
  const forLayout = whole ? graph : { ...graph, edges: graph.edges.filter((e) => ids.has(String(e.source)) && ids.has(String(e.target))) };
  const computed = computeLayout(forLayout, options.layout ?? DEFAULT_LAYOUT, options.layoutOptions);
  const out: Positions = {};
  for (const node of graph.nodes) {
    const id = String(node.id);
    out[id] = options.positions?.[id] ?? computed[id] ?? node.position ?? { x: 0, y: 0 };
  }
  return out;
}

export function buildScene(graph: CanonicalGraph, options: SceneOptions = {}): Scene {
  const positions = placeNodes(graph, options);
  const selected: SelectionSets = { nodes: new Set([...(options.selected?.nodes ?? [])].map(String)), edges: new Set([...(options.selected?.edges ?? [])].map(String)) };
  const ctx: StyleContext = { graph, selected };
  const palette = options.palette?.length ? options.palette : DEFAULT_PALETTE;
  const typeColor = new Map<string, string>();
  const colorOf = (type: string | undefined): string => {
    const key = type ?? '';
    if (!typeColor.has(key)) typeColor.set(key, palette[typeColor.size % palette.length]!);
    return typeColor.get(key)!;
  };
  const labelOf = options.label ?? defaultLabel;

  const nodes: SceneNode[] = graph.nodes.map((node) => {
    const id = String(node.id);
    const isSelected = selected.nodes.has(id);
    const base: NodeStyle = {
      r: DEFAULT_NODE_RADIUS,
      fill: colorOf(node.type),
      stroke: isSelected ? DEFAULT_SELECTED_STROKE : '#fff',
      label: labelOf(node),
      opacity: 1,
    };
    const { x, y } = positions[id]!;
    return { ...base, ...(options.nodeStyle?.(node, ctx) ?? {}), id, type: node.type, x, y, selected: isSelected };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const edges: SceneEdge[] = [];
  for (const edge of graph.edges) {
    const a = byId.get(String(edge.source));
    const b = byId.get(String(edge.target));
    if (!a || !b) continue; // a dangling edge is not drawn
    const id = String(edge.id);
    const isSelected = selected.edges.has(id);
    const base: EdgeStyle = { stroke: isSelected ? DEFAULT_SELECTED_STROKE : DEFAULT_EDGE_STROKE, width: isSelected ? 2.5 : 1.5, opacity: 0.8, dashed: false };
    const [x1, y1, x2, y2] = rimToRim(a, b);
    edges.push({ ...base, ...(options.edgeStyle?.(edge, ctx) ?? {}), id, source: a.id, target: b.id, directed: graph.directed, x1, y1, x2, y2, selected: isSelected });
  }

  const groups = buildGroups(graph, nodes, options);
  const bounds = boundsOf([...nodes.map((n) => ({ x: n.x, y: n.y, r: n.r })), ...groups.flatMap((g) => [{ x: g.box.minX, y: g.box.minY }, { x: g.box.maxX, y: g.box.maxY }])]);
  return { nodes, edges, groups, bounds };
}

/** The two ends of an edge pulled back to the rim of each node (a self-loop, or two nodes in one place, is a point). */
function rimToRim(a: SceneNode, b: SceneNode): [number, number, number, number] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d <= a.r + b.r) return [a.x, a.y, b.x, b.y];
  const ux = dx / d;
  const uy = dy / d;
  return [a.x + ux * a.r, a.y + uy * a.r, b.x - ux * b.r, b.y - uy * b.r];
}

function buildGroups(graph: CanonicalGraph, nodes: SceneNode[], options: SceneOptions): SceneGroup[] {
  if (!options.groupBy) return [];
  const members = new Map<string, SceneNode[]>();
  graph.nodes.forEach((node, i) => {
    const name = options.groupBy!(node);
    if (name === null || name === undefined || name === '') return;
    const list = members.get(String(name));
    if (list) list.push(nodes[i]!);
    else members.set(String(name), [nodes[i]!]);
  });
  return [...members].map(([name, list]) => {
    const box = boundsOf(list.map((n) => ({ x: n.x, y: n.y, r: n.r + GROUP_PADDING })))!;
    return { name, box, members: list.map((n) => n.id), fill: DEFAULT_GROUP_FILL, stroke: DEFAULT_GROUP_STROKE, ...(options.groupStyle?.(name) ?? {}) };
  });
}
