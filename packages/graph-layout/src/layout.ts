/**
 * The layout engine — *applies* a `GraphLayout` hint to a canonical graph and returns node
 * positions. Renderer-agnostic and dependency-free: positions are written back into the
 * presentation layer (`GraphLayout.positions`) so any renderer (sigma, React Flow, …) can place
 * nodes without each reimplementing layout. Reuses `@zodal/graph-compute` for ego rings
 * (`neighborhood`).
 *
 * Algorithms (by `GraphLayout.algorithm`):
 *  - `hierarchical` / `dagre` / `elk` → **layered-by-rank** (longest-path depth, or a custom
 *    `rankBy`); ideal for leveled DAGs. `direction` (TB/LR/BT/RL) orients the ranks.
 *  - `radial` → **ego rings** by hop-distance from a focus set (focus at centre), each wide enough for its nodes.
 *  - `swimlane` → **lanes** partitioned by a categorical field (default: node `type`).
 *  - `force` → a small force-directed pass ({@link forceDirected}), or the engine in `opts.force`.
 *  - `circular` → all nodes on one ring.
 *  - `preset` → use the spec's own `positions`.
 *
 * With `opts.groupBy`, the layered and force layouts are **compound**: each group is laid out on its
 * own, then the groups are placed as boxes, so a box around a group holds its members only.
 *
 * An edge with an end that is no node of the graph (a filtered or partly loaded graph has them)
 * takes no part in a layout: only nodes get positions.
 */

import type { CanonicalGraph, GraphLayout } from '@zodal/graph-core';
import { buildIndex, neighborhood, type AdjEntry, type GraphIndex } from '@zodal/graph-compute';
import { extent, forceDirected, separate, type CentredBox, type ForceEngine } from './force.js';

export interface Position {
  x: number;
  y: number;
}
export type Positions = Record<string, Position>;

export interface LayoutOptions {
  /** Distance between successive ranks (layered) / lanes (swimlane) / rings (radial: the least distance). */
  rankSep?: number;
  /** Distance between nodes within a rank / lane / circle; the least one within a ring (radial). */
  nodeSep?: number;
  /**
   * Layered: a node's rank key (number → used directly; string/other → ordered categorically).
   * Swimlane: a node's lane key. Default: the node's `type` (swimlane) / longest-path depth (layered).
   */
  rankBy?: (nodeId: string, graph: CanonicalGraph) => number | string;
  /**
   * Layered and force: the group a node belongs to, or nothing. Members of a group are placed
   * together, and no other node falls among them. Groups are ranked by the edges between them
   * (`rankBy` ranks nodes inside a group). The other algorithms ignore it.
   */
  groupBy?: (nodeId: string, graph: CanonicalGraph) => string | null | undefined;
  /** With `groupBy`: the least distance between nodes of two groups (default: twice `nodeSep`). */
  groupSep?: number;
  /** Force: the engine to use instead of the built-in one (d3-force, ForceAtlas2, for thousands of nodes). `nodeSep` is its `distance`. */
  force?: ForceEngine;
  /** Radial: focus node id(s) placed at the centre (overrides `spec.params.focus`). */
  focus?: string[];
  /** Radial: max ring to lay out reachable nodes into (default: cover the whole graph). */
  radius?: number;
}

const DEFAULT_RANK_SEP = 160;
const DEFAULT_NODE_SEP = 80;

/** Apply `spec` to `graph`, returning positions keyed by node id. */
export function layout(graph: CanonicalGraph, spec: GraphLayout, opts: LayoutOptions = {}): Positions {
  switch (spec.algorithm) {
    case 'preset':
      return { ...(spec.positions ?? {}) };
    case 'radial':
      return radial(graph, spec, opts);
    case 'swimlane':
      return swimlane(graph, spec, opts);
    case 'circular':
      return circular(graph, opts);
    case 'force':
      return grouped(graph, spec, opts) ?? force(graph, opts);
    case 'hierarchical':
    case 'dagre':
    case 'elk':
    default:
      return grouped(graph, spec, opts) ?? layered(graph, spec, opts);
  }
}

/** Convenience: return a copy of `spec` with computed `positions` filled in. */
export function applyLayout(
  graph: CanonicalGraph,
  spec: GraphLayout,
  opts: LayoutOptions = {},
): GraphLayout {
  return { ...spec, positions: layout(graph, spec, opts) };
}

// --- helpers -----------------------------------------------------------------

/** `graph` with only the edges whose two ends are nodes, for what reads its edges itself (`buildIndex` leaves the others out). */
function withoutDanglingEdges(graph: CanonicalGraph): CanonicalGraph {
  const ids = new Set(graph.nodes.map((n) => n.id));
  const edges = graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  return edges.length === graph.edges.length ? graph : { ...graph, edges };
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

const isHorizontal = (dir?: string): boolean => dir === 'LR' || dir === 'RL';
const isReversed = (dir?: string): boolean => dir === 'BT' || dir === 'RL';

/**
 * Longest-path depth per node (0 at sources). In a directed graph, an edge that closes a cycle (seen
 * from the first node declared) takes no part and points back up; every other edge points down. In
 * an undirected one, where every edge goes both ways, a node's distance from the first node of its
 * component.
 */
function depthRank(index: GraphIndex): Map<string, number> {
  const rank = new Map<string, number>();
  if (!index.directed) {
    for (const first of index.nodes) {
      if (rank.has(first)) continue;
      for (const [n, hops] of neighborhood(index, [first], { radius: Infinity })) rank.set(n, hops);
    }
    return rank;
  }
  // Depth first, keeping the nodes of the current path: an edge to one of them closes a cycle.
  // Nodes finish after everything below them, so the reverse order is a topological one.
  const finished: string[] = [];
  const state = new Map<string, 'on the path' | 'finished'>();
  const closing = new Set<AdjEntry>(); // the steps themselves: edge ids may be missing or repeated
  for (const root of index.nodes) {
    if (state.has(root)) continue;
    state.set(root, 'on the path');
    const path = [{ node: root, next: 0 }];
    while (path.length > 0) {
      const top = path[path.length - 1]!;
      const step = index.outgoing.get(top.node)![top.next++];
      if (!step) {
        state.set(top.node, 'finished');
        finished.push(top.node);
        path.pop();
      } else if (!state.has(step.to)) {
        state.set(step.to, 'on the path');
        path.push({ node: step.to, next: 0 });
      } else if (state.get(step.to) === 'on the path') {
        closing.add(step);
      }
    }
  }
  for (const n of index.nodes) rank.set(n, 0);
  for (const u of finished.reverse()) {
    for (const step of index.outgoing.get(u)!) {
      if (!closing.has(step)) rank.set(step.to, Math.max(rank.get(step.to)!, rank.get(u)! + 1));
    }
  }
  return rank;
}

/** Map arbitrary rank keys to contiguous integer ranks (numbers kept, others ordered). */
function integerRanks(raw: Map<string, number | string>): Map<string, number> {
  const allNumeric = [...raw.values()].every((v) => typeof v === 'number');
  if (allNumeric) return raw as Map<string, number>;
  const distinct = [...new Set([...raw.values()])].sort((a, b) =>
    String(a).localeCompare(String(b)),
  );
  const index = new Map(distinct.map((v, i) => [v, i]));
  return new Map([...raw].map(([id, v]) => [id, index.get(v)!]));
}

function layered(graph: CanonicalGraph, spec: GraphLayout, opts: LayoutOptions): Positions {
  const index = buildIndex(graph);
  const rankSep = opts.rankSep ?? DEFAULT_RANK_SEP;
  const nodeSep = opts.nodeSep ?? DEFAULT_NODE_SEP;
  const rankOf = opts.rankBy
    ? integerRanks(new Map(index.nodes.map((id) => [id, opts.rankBy!(id, graph)])))
    : depthRank(index);

  const byRank = new Map<number, string[]>();
  for (const id of index.nodes) push(byRank, rankOf.get(id) ?? 0, id);

  const horizontal = isHorizontal(spec.direction);
  const reversed = isReversed(spec.direction);
  const pos: Positions = {};
  for (const [r, ids] of [...byRank].sort((a, b) => a[0] - b[0])) {
    const across = (reversed ? -r : r) * rankSep;
    ids.forEach((id, i) => {
      const along = (i - (ids.length - 1) / 2) * nodeSep;
      pos[id] = horizontal ? { x: across, y: along } : { x: along, y: across };
    });
  }
  return pos;
}

function force(graph: CanonicalGraph, opts: LayoutOptions): Positions {
  const distance = opts.nodeSep ?? DEFAULT_NODE_SEP;
  const pos = (opts.force ?? forceDirected)(withoutDanglingEdges(graph), { distance });
  if (opts.force) return pos; // its own business
  const boxes = graph.nodes.map((n) => ({ ...pos[n.id]!, width: distance / 2, height: distance / 2 }));
  separate(boxes);
  return Object.fromEntries(graph.nodes.map((n, i) => [n.id, { x: boxes[i]!.x, y: boxes[i]!.y }]));
}

/** A group (or a node in none) while the groups are placed: its members around (0, 0), and the room it takes. */
interface Block extends CentredBox {
  ids: readonly string[];
  pos: Positions;
}

/** The compound layout: each group on its own, then the groups as boxes. `undefined` when nothing is grouped. */
function grouped(whole: CanonicalGraph, spec: GraphLayout, opts: LayoutOptions): Positions | undefined {
  const { groupBy, rankBy } = opts;
  if (!groupBy) return undefined;
  const graph = withoutDanglingEdges(whole);
  const rankSep = opts.rankSep ?? DEFAULT_RANK_SEP;
  const nodeSep = opts.nodeSep ?? DEFAULT_NODE_SEP;
  const groupSep = opts.groupSep ?? 2 * nodeSep;
  const horizontal = isHorizontal(spec.direction);

  const members = new Map<string, CanonicalGraph['nodes']>();
  const blockOf = new Map<string, string>();
  for (const node of graph.nodes) {
    const name = groupBy(node.id, whole);
    const key = name === null || name === undefined || name === '' ? `node ${node.id}` : `group ${name}`;
    push(members, key, node);
    blockOf.set(node.id, key);
  }
  if (![...members.keys()].some((key) => key.startsWith('group '))) return undefined;

  const inside = new Map<string, CanonicalGraph['edges']>();
  for (const e of graph.edges) if (blockOf.get(e.source) === blockOf.get(e.target)) push(inside, blockOf.get(e.source)!, e);

  const inGroup: LayoutOptions = { ...opts, groupBy: undefined, rankBy: rankBy && ((id) => rankBy(id, whole)) };
  const blocks = new Map<string, Block>();
  for (const [key, nodes] of members) {
    const ids = nodes.map((n) => n.id);
    const pos = layout({ ...graph, nodes, edges: inside.get(key) ?? [] }, spec, inGroup);
    for (const id of ids) if (!pos[id]) throw new Error(`layout: the force engine gave no position for the node ${JSON.stringify(id)}`);
    const { min: left, max: right } = extent(ids.map((id) => pos[id]!.x));
    const { min: top, max: bottom } = extent(ids.map((id) => pos[id]!.y));
    // Half the distance to a neighbour on each side: two nodes in no group stay as far apart as in a flat layout.
    const isGroup = key.startsWith('group ');
    const along = isGroup ? groupSep : nodeSep;
    const across = isGroup ? Math.max(groupSep, rankSep) : spec.algorithm === 'force' ? nodeSep : rankSep;
    blocks.set(key, {
      ids,
      pos: Object.fromEntries(ids.map((id) => [id, { x: pos[id]!.x - (left + right) / 2, y: pos[id]!.y - (top + bottom) / 2 }])),
      x: 0,
      y: 0,
      width: right - left + (horizontal ? across : along),
      height: bottom - top + (horizontal ? along : across),
    });
  }

  // The graph of the blocks: an edge of the graph between two of them is an edge here.
  const keys = [...blocks.keys()] as CanonicalGraph['nodes'][number]['id'][];
  const between: CanonicalGraph = {
    ...graph,
    directed: true,
    multigraph: true,
    nodes: keys.map((id) => ({ id, kind: 'entity' })),
    edges: graph.edges
      .map((e) => ({ ...e, source: blockOf.get(e.source)! as typeof e.source, target: blockOf.get(e.target)! as typeof e.target }))
      .filter((e) => e.source !== e.target),
  };
  if (spec.algorithm === 'force') {
    const list = [...blocks.values()];
    // Half their size apart: `separate` does the rest, so small groups do not drift away from a big one.
    const size = list.reduce((sum, b) => sum + Math.hypot(b.width, b.height), 0) / list.length;
    const centres = (opts.force ?? forceDirected)(between, { distance: size / 2 });
    for (const key of keys) {
      if (!centres[key]) throw new Error(`layout: the force engine gave no position for the group ${JSON.stringify(key)}`);
      Object.assign(blocks.get(key)!, centres[key]);
    }
    separate(list);
  } else {
    placeInRows(keys.map((key) => blocks.get(key)!), depthRank(buildIndex(between)), keys, spec.direction);
  }
  return Object.fromEntries([...blocks.values()].flatMap((b) => b.ids.map((id) => [id, { x: b.x + b.pos[id]!.x, y: b.y + b.pos[id]!.y }])));
}

/** Set the centres of boxes in rows by rank (columns when horizontal), each row as deep as its deepest box and centred. */
function placeInRows(boxes: CentredBox[], rankOf: Map<string, number>, keys: string[], direction?: GraphLayout['direction']): void {
  const [along, across, wide, deep] = isHorizontal(direction) ? (['y', 'x', 'height', 'width'] as const) : (['x', 'y', 'width', 'height'] as const);
  const sign = isReversed(direction) ? -1 : 1;
  const rows: CentredBox[][] = [];
  keys.forEach((key, i) => (rows[rankOf.get(key)!] ??= []).push(boxes[i]!));
  let edge = 0;
  for (const row of rows) {
    const depth = extent(row.map((b) => b[deep])).max;
    let start = -row.reduce((sum, b) => sum + b[wide], 0) / 2;
    for (const box of row) {
      box[along] = start + box[wide] / 2;
      box[across] = sign * (edge + depth / 2);
      start += box[wide];
    }
    edge += depth;
  }
}

function radial(graph: CanonicalGraph, spec: GraphLayout, opts: LayoutOptions): Positions {
  const index = buildIndex(graph);
  const ringSep = opts.rankSep ?? DEFAULT_RANK_SEP;
  const nodeSep = opts.nodeSep ?? DEFAULT_NODE_SEP;
  const focus =
    opts.focus ??
    (Array.isArray(spec.params?.focus) ? (spec.params!.focus as string[]) : undefined) ??
    index.nodes.slice(0, 1);
  const dist = neighborhood(index, focus, {
    radius: opts.radius ?? index.nodes.length,
    direction: 'both',
  });

  const byRing = new Map<number, string[]>();
  for (const id of index.nodes) push(byRing, dist.get(id) ?? -1, id); // -1 = unreached
  const maxRing = Math.max(0, ...[...byRing.keys()].filter((r) => r >= 0));

  const pos: Positions = {};
  let radius = 0;
  for (let ring = 0; ring <= maxRing + 1; ring++) {
    const ids = byRing.get(ring > maxRing ? -1 : ring) ?? [];
    // the least radius at which neighbours on the ring are `nodeSep` apart
    const roomy = ids.length > 1 ? nodeSep / (2 * Math.sin(Math.PI / ids.length)) : 0;
    radius = ring === 0 ? roomy : Math.max(radius + ringSep, roomy);
    ids.forEach((id, i) => {
      const theta = (i / ids.length) * 2 * Math.PI;
      pos[id] = { x: radius * Math.cos(theta), y: radius * Math.sin(theta) };
    });
  }
  return pos;
}

function swimlane(graph: CanonicalGraph, spec: GraphLayout, opts: LayoutOptions): Positions {
  const index = buildIndex(graph);
  const laneSep = opts.rankSep ?? DEFAULT_RANK_SEP + 60;
  const nodeSep = opts.nodeSep ?? DEFAULT_NODE_SEP;
  const typeOf = new Map<string, string>(graph.nodes.map((n) => [String(n.id), n.type ?? '∅']));
  const laneBy = opts.rankBy ?? ((id: string) => String(typeOf.get(id) ?? '∅'));

  const laneKey = new Map(index.nodes.map((id) => [id, String(laneBy(id, graph))]));
  const lanes = [...new Set([...laneKey.values()])].sort((a, b) => a.localeCompare(b));
  const laneIndex = new Map(lanes.map((l, i) => [l, i]));
  const counters = new Map<string, number>();

  const horizontal = isHorizontal(spec.direction);
  const pos: Positions = {};
  for (const id of index.nodes) {
    const lane = laneKey.get(id)!;
    const k = counters.get(lane) ?? 0;
    counters.set(lane, k + 1);
    const laneCoord = laneIndex.get(lane)! * laneSep;
    const along = k * nodeSep;
    pos[id] = horizontal ? { x: along, y: laneCoord } : { x: laneCoord, y: along };
  }
  return pos;
}

function circular(graph: CanonicalGraph, opts: LayoutOptions): Positions {
  const ids = graph.nodes.map((n) => n.id);
  const n = ids.length || 1;
  const sep = opts.nodeSep ?? DEFAULT_NODE_SEP;
  const radius = (sep * n) / (2 * Math.PI);
  const pos: Positions = {};
  ids.forEach((id, i) => {
    const theta = (i / n) * 2 * Math.PI;
    pos[id] = { x: radius * Math.cos(theta), y: radius * Math.sin(theta) };
  });
  return pos;
}
