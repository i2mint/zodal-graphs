/**
 * The scene of a graph: the canonical graph plus positions plus style, turned into plain shapes
 * (circles, lines and curves, boxes, labels) with no DOM. `buildScene` is pure, so what a page will show can
 * be checked in node, and a canvas or a server-side renderer could draw the same scene.
 *
 * Positions come from `@zodal/graph-layout` (the graph's `GraphLayout` hint), or from the caller.
 * Style is a default (a categorical colour per node `type`) that the caller's `nodeStyle` /
 * `edgeStyle` hooks override per element; `groupBy` adds compound boxes around the nodes it names.
 */

import type { CanonicalGraph, GraphEdge, GraphLayout, GraphNode } from '@zodal/graph-core';
import { layout as computeLayout, type LayoutOptions, type Position, type Positions } from '@zodal/graph-layout';
import { courseBetween, edgePoints, loopAt, type EdgeCourse, type Point } from './curve.js';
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
  /** Positions the caller has already (override the layout, node by node). One with a coordinate that is not a finite number counts as not given. */
  positions?: Positions;
  /** Per-node style over the defaults. A key that is `undefined`, or a number that cannot be drawn (`NaN`, a negative radius), leaves the default. */
  nodeStyle?: (node: GraphNode, ctx: StyleContext) => Partial<NodeStyle> | void;
  /** Per-edge style over the defaults, in the same way. */
  edgeStyle?: (edge: GraphEdge, ctx: StyleContext) => Partial<EdgeStyle> | void;
  /** The text of a node; default its `data.label`, `data.name`, else its id. */
  label?: (node: GraphNode) => string;
  /** The compound group a node belongs to, or nothing: a box is drawn around each group's nodes, and a layered or force layout keeps them together. */
  groupBy?: (node: GraphNode) => string | null | undefined;
  /** Style of a group box, by group name. */
  groupStyle?: (name: string) => Partial<GroupStyle> | void;
  /** The room between two edges that join the same nodes, and between the tips of two loops of one node, in graph units; default 18. With 0 (or less) they are drawn on top of each other. */
  edgeGap?: number;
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

export interface SceneEdge extends EdgeStyle, EdgeCourse {
  id: string;
  source: string;
  target: string;
  directed: boolean;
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
  /** The bounding box of all the shapes (the text is not counted), or `null` for an empty graph. */
  bounds: Box | null;
}

/** The default categorical palette (readable on white and on dark). */
export const DEFAULT_PALETTE: readonly string[] = ['#4c78a8', '#f58518', '#54a24b', '#e45756', '#72b7b2', '#b279a2', '#9d755d', '#bab0ac'];

const DEFAULT_NODE_RADIUS = 14;
const DEFAULT_EDGE_GAP = 18;
const GROUP_PADDING = 22;
/** How far apart, and below the lowest of the others, nodes go whose own position cannot be used: clear of nodes of an ordinary size. */
const STRAY_GAP = 80;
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

/** A copy of a position that can be drawn, else `undefined`. */
const usable = (p: Position | null | undefined): Position | undefined => (Number.isFinite(p?.x) && Number.isFinite(p?.y) ? { x: p!.x, y: p!.y } : undefined);

/**
 * Positions for every node: the caller's `positions`, then the layout's, then the node's own `position` hint, else the origin.
 * With no `layout` option and a `position` on every node, the nodes' hints are used and no layout runs, unless none of them is usable.
 * A position with a coordinate that is not a finite number counts as not given, wherever it comes from; among hints,
 * such nodes go below all the others, which stay where they are.
 */
export function placeNodes(graph: CanonicalGraph, options: SceneOptions = {}): Positions {
  // an id may be `constructor`, which every object inherits: what is found there has no coordinates, so `usable` turns it down
  const given = (node: GraphNode): Position | undefined => usable(options.positions?.[String(node.id)]);
  if (!options.layout && graph.nodes.every((n) => n.position) && graph.nodes.some((n) => usable(n.position))) {
    const placed = graph.nodes.map((n) => given(n) ?? usable(n.position));
    const box = boundsOf(placed.flatMap((p) => p ?? []))!;
    const columns = Math.ceil(Math.sqrt(placed.filter((p) => !p).length));
    let strays = 0;
    const below = (): Position => {
      const i = strays++;
      return { x: box.minX + (i % columns) * STRAY_GAP, y: box.maxY + (1 + Math.floor(i / columns)) * STRAY_GAP };
    };
    return Object.fromEntries(graph.nodes.map((n, i) => [String(n.id), placed[i] ?? below()]));
  }
  const { groupBy } = options;
  const byId = groupBy && new Map(graph.nodes.map((n) => [String(n.id), n]));
  // a group box should hold its members only: the layered and force layouts keep them together
  const layoutOptions = byId ? { groupBy: (id: string) => groupBy(byId.get(String(id))!), ...options.layoutOptions } : options.layoutOptions;
  const computed = computeLayout(graph, options.layout ?? DEFAULT_LAYOUT, layoutOptions);
  return Object.fromEntries(graph.nodes.map((n) => [String(n.id), given(n) ?? usable(computed[String(n.id)]) ?? usable(n.position) ?? { x: 0, y: 0 }]));
}

/** The defaults with what a style hook answered over them: one record with a hole in it should not spoil the whole picture. */
function styled<S extends object>(base: S, over: Partial<S> | void): S {
  const out = { ...base };
  for (const [key, value] of Object.entries(over ?? {}) as [keyof S, S[keyof S]][]) {
    // the numbers of a style are a radius, a width and an opacity
    if (typeof base[key] === 'number' ? Number.isFinite(value) && (value as number) >= 0 : value !== undefined && value !== null) out[key] = value;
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
    const style = styled(base, options.nodeStyle?.(node, ctx));
    return { ...style, label: String(style.label ?? ''), id, type: node.type, x, y, selected: isSelected };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const edges: SceneEdge[] = [];
  const courses = courseEdges(graph.edges, byId, Number.isFinite(options.edgeGap) ? Math.max(0, options.edgeGap!) : DEFAULT_EDGE_GAP);
  graph.edges.forEach((edge, i) => {
    const course = courses.get(i);
    if (!course) return;
    const id = String(edge.id);
    const isSelected = selected.edges.has(id);
    const base: EdgeStyle = { stroke: isSelected ? DEFAULT_SELECTED_STROKE : DEFAULT_EDGE_STROKE, width: isSelected ? 2.5 : 1.5, opacity: 0.8, dashed: false };
    edges.push({ ...styled(base, options.edgeStyle?.(edge, ctx)), id, source: String(edge.source), target: String(edge.target), directed: graph.directed, ...course, selected: isSelected });
  });

  const groups = buildGroups(graph, nodes, options);
  const within = boundsOf([...nodes.map((n) => ({ x: n.x, y: n.y, r: n.r })), ...groups.flatMap((g) => [{ x: g.box.minX, y: g.box.minY }, { x: g.box.maxX, y: g.box.maxY }])]);
  // a curve can reach outside; only one whose control points do needs following
  const outside = (p: Point): boolean => p.x < within!.minX || p.x > within!.maxX || p.y < within!.minY || p.y > within!.maxY;
  const reaching = edges.filter((e) => e.bend.some(outside)).flatMap(edgePoints);
  const bounds = within && reaching.length > 0 ? boundsOf([{ x: within.minX, y: within.minY }, { x: within.maxX, y: within.maxY }, ...reaching]) : within;
  return { nodes, edges, groups, bounds };
}

/**
 * The course of every edge that has both ends, by its place in `edges`. Edges between the same two
 * nodes (in either direction) are spread evenly around the straight line, so each can be seen and
 * tapped; the loops of a node nest.
 */
function courseEdges(edges: readonly GraphEdge[], byId: ReadonlyMap<string, SceneNode>, gap: number): Map<number, EdgeCourse> {
  const place = new Map([...byId.keys()].map((id, i) => [id, i]));
  const bundles = new Map<number, number[]>();
  edges.forEach((edge, i) => {
    const from = place.get(String(edge.source));
    const to = place.get(String(edge.target));
    if (from === undefined || to === undefined) return; // a dangling edge is not drawn
    const key = Math.min(from, to) * place.size + Math.max(from, to); // the same for both directions
    const bundle = bundles.get(key);
    if (bundle) bundle.push(i);
    else bundles.set(key, [i]);
  });
  const out = new Map<number, EdgeCourse>();
  for (const bundle of bundles.values()) {
    const first = String(edges[bundle[0]!]!.source);
    bundle.forEach((i, k) => {
      const a = byId.get(String(edges[i]!.source))!;
      const b = byId.get(String(edges[i]!.target))!;
      if (a === b) return void out.set(i, loopAt(a, k * gap));
      // many edges between two near nodes move closer together, rather than bow out further than the nodes are apart
      const step = Math.min(gap, Math.hypot(b.x - a.x, b.y - a.y) / bundle.length);
      const offset = (k - (bundle.length - 1) / 2) * step;
      out.set(i, courseBetween(a, b, a.id === first ? offset : -offset)); // "left" is the other side for an edge that runs back
    });
  }
  return out;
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
    return { name, box, members: list.map((n) => n.id), ...styled<GroupStyle>({ fill: DEFAULT_GROUP_FILL, stroke: DEFAULT_GROUP_STROKE }, options.groupStyle?.(name)) };
  });
}
