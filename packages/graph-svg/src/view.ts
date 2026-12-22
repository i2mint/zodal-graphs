/**
 * The plain-DOM renderer: `createSvgGraph(container, graph, options)` draws the scene as one SVG
 * (groups behind, edges, nodes, labels) with no framework, and returns a handle to update it, move
 * the view, read the selection and tear it down. Pan, pinch, wheel-zoom and tap come from
 * `attachGestures`; what is under a tap comes from the pure `hitTest`. Everything the page can
 * change goes through `update`, which redraws from the scene (a few hundred nodes is cheap; the
 * view transform is one `transform` attribute, so panning and zooming never rebuild the scene).
 *
 * Without a pointer: the nodes are buttons with one Tab stop between them. Arrows move to the next
 * node that way (panning to it), Home and End to the first and last, Enter or Space taps, Escape
 * clears the selection, `+` `-` zoom and `0` fits. Each node's name says what it is joined to
 * (`navigate.ts`). `keyboard: false` draws a plain picture instead.
 */

import type { CanonicalGraph } from '@zodal/graph-core';
import { attachGestures } from './gestures.js';
import { stopShort, type Point } from './curve.js';
import { hitTest, type Hit } from './hit.js';
import { describeNode, linksOf, nodeToward, readingOrder, type Direction, type NodeLinks } from './navigate.js';
import { buildScene, type Scene, type SceneEdge, type SceneNode, type SceneOptions } from './scene.js';
import { fitTransform, toGraph, zoomAt, IDENTITY, type Transform } from './transform.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** What is selected: node ids and edge ids are separate (the shape of `GraphSelection` in `@zodal/graph-core`). */
export interface ViewSelection {
  nodes: string[];
  edges: string[];
}

export interface SvgGraphOptions extends SceneOptions {
  /** Called with what a tap landed on (`null` for empty space). */
  onTap?: (hit: Hit, event: Event) => void;
  /** Called when the pointer moves over a different element (a mouse only). */
  onHover?: (hit: Hit) => void;
  /** Tapping a node toggles it in the selection (`'single'`: it replaces it). Default `'single'`; `'none'` leaves selection to the caller. */
  selectMode?: 'single' | 'multiple' | 'none';
  /** Called whenever the selection changes. */
  onSelect?: (selection: ViewSelection) => void;
  /** Zoom limits. */
  minZoom?: number;
  maxZoom?: number;
  /** Space around the graph when fitted, in px. */
  padding?: number;
  /** Fit the graph into view on creation and whenever the graph changes. Default `true`. */
  autoFit?: boolean;
  /** Extra reach of a tap in px (a finger is wide). */
  touchRadius?: number;
  /** Largest movement in px, and longest press in ms, that still count as a tap. */
  tapSlop?: number;
  tapMs?: number;
  /** Wheel sensitivity. */
  wheelSpeed?: number;
  /** Show labels under the nodes when the zoom is at least this (declutter a large graph). Default 0.5. */
  labelMinZoom?: number;
  /** Whether the nodes can be reached and worked from the keyboard. Default `true`. */
  keyboard?: boolean;
  /** The name of the whole graph for a screen reader. Default: how many nodes and edges it has. */
  ariaLabel?: string;
  /** A node's name for a screen reader, in place of `describeNode`. */
  describe?: (node: SceneNode, links: NodeLinks) => string;
  /** The document to build the SVG in (a test's, or an iframe's). */
  document?: Document;
}

export interface SvgGraphView {
  /** The `<svg>` element. */
  readonly element: SVGSVGElement;
  /** The scene as drawn. */
  readonly scene: Scene;
  /** Redraw with a new graph and / or options (merged over the last). */
  update(graph?: CanonicalGraph, options?: Partial<SvgGraphOptions>): void;
  getTransform(): Transform;
  setTransform(t: Transform): void;
  /** Fit the whole graph into the view. */
  fit(): void;
  getSelection(): ViewSelection;
  setSelection(selection: { nodes?: Iterable<string>; edges?: Iterable<string> }): void;
  destroy(): void;
}

const DEFAULTS = {
  selectMode: 'single' as 'single' | 'multiple' | 'none',
  minZoom: 0.05,
  maxZoom: 8,
  padding: 24,
  autoFit: true,
  touchRadius: 10,
  tapSlop: 6,
  tapMs: 500,
  wheelSpeed: 0.0015,
  labelMinZoom: 0.5,
  keyboard: true,
} as const;

const ARROWS: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
/** How much one press of `+` or `-` zooms. */
const KEY_ZOOM = 1.25;
/** How far the focus ring stands off its node. */
const RING_GAP = 4;

/** No arrowhead is shorter than this, however near its two nodes are; for a thin edge (a graph drawn at a small scale), than this many widths. */
const MIN_HEAD = 4;
const MIN_HEAD_WIDTHS = 2.7;

/** The arrowhead of an edge: how far back from the tip the shaft stops, and the base of the triangle where that is not the same place; null when the edge has no direction to point along. */
function arrowhead(edge: SceneEdge): { cut: number; base?: Point } | null {
  // the curve's own direction at its end: from the last control point (or the start) that is not on the tip
  const before = [{ x: edge.x1, y: edge.y1 }, ...edge.bend].reverse().find((p) => Math.hypot(edge.x2 - p.x, edge.y2 - p.y) > 1e-6);
  if (!before) return null;
  const d = Math.hypot(edge.x2 - before.x, edge.y2 - before.y);
  const length = Math.min(5 + 3 * edge.width, d * (edge.bend.length === 0 ? 0.6 : 0.45)); // a short edge gets a smaller head, not none
  const least = Math.min(MIN_HEAD, MIN_HEAD_WIDTHS * edge.width);
  if (length >= least) return { cut: length };
  // nodes that almost touch: a head of the least size along that direction, longer than what the shaft gives up
  return { cut: length, base: { x: edge.x2 - ((edge.x2 - before.x) / d) * least, y: edge.y2 - ((edge.y2 - before.y) / d) * least } };
}

/** The triangle from where the shaft stops to the tip. */
function headPoints(base: Point, tip: Point): string {
  const dx = (tip.x - base.x) * 0.42;
  const dy = (tip.y - base.y) * 0.42;
  return `${tip.x},${tip.y} ${base.x - dy},${base.y + dx} ${base.x + dy},${base.y - dx}`;
}

export function createSvgGraph(container: Element, graph: CanonicalGraph, options: SvgGraphOptions = {}): SvgGraphView {
  const doc = options.document ?? container.ownerDocument;
  const el = <K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
    const node = doc.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  let current = graph;
  let opts: SvgGraphOptions = { ...options };
  const toSets = (x: { nodes?: Iterable<string>; edges?: Iterable<string> } | undefined): { nodes: Set<string>; edges: Set<string> } => ({ nodes: new Set([...(x?.nodes ?? [])].map(String)), edges: new Set([...(x?.edges ?? [])].map(String)) });
  let selection = toSets(options.selected);
  let transform: Transform = IDENTITY;
  let hovered: string | null = null;
  const cfg = <K extends keyof typeof DEFAULTS>(key: K): (typeof DEFAULTS)[K] => (opts[key] ?? DEFAULTS[key]) as (typeof DEFAULTS)[K];

  const svg = el('svg', { width: '100%', height: '100%' });
  svg.style.touchAction = 'none'; // the gestures are ours, not the browser's
  svg.style.userSelect = 'none';
  const world = el('g', { class: 'zg-world' });
  const gGroups = el('g', { class: 'zg-groups' });
  const gEdges = el('g', { class: 'zg-edges' });
  const gNodes = el('g', { class: 'zg-nodes' });
  const gLabels = el('g', { class: 'zg-labels', 'pointer-events': 'none' });
  const gFocus = el('g', { class: 'zg-focus', 'pointer-events': 'none' });
  world.append(gGroups, gEdges, gNodes, gLabels, gFocus);
  /** The node that holds the graph's Tab stop. */
  let stop: string | null = null;
  let circles = new Map<string, SVGCircleElement>();
  svg.append(world);
  container.appendChild(svg);

  let scene: Scene = buildScene(current, { ...opts, selected: selection });

  const size = (): { width: number; height: number } => {
    const r = (container as HTMLElement).getBoundingClientRect?.();
    return { width: r?.width || Number(svg.getAttribute('data-width')) || 800, height: r?.height || Number(svg.getAttribute('data-height')) || 600 };
  };
  const limits = (): { minZoom: number; maxZoom: number } => ({ minZoom: cfg('minZoom'), maxZoom: cfg('maxZoom') });

  const applyTransform = (): void => {
    world.setAttribute('transform', `translate(${transform.x} ${transform.y}) scale(${transform.k})`);
    gLabels.setAttribute('display', transform.k >= cfg('labelMinZoom') ? 'inline' : 'none');
  };

  /** The node with the keyboard focus, if it is one of this graph's. */
  const focusedNode = (): string | null => {
    const active = (svg.getRootNode() as Document | ShadowRoot).activeElement;
    return active && gNodes.contains(active) ? active.getAttribute('data-node') : null;
  };

  const ringAround = (id: string | null): void => {
    gFocus.replaceChildren();
    const node = scene.nodes.find((n) => n.id === id);
    if (node) gFocus.appendChild(el('circle', { cx: node.x, cy: node.y, r: node.r + RING_GAP, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }));
  };

  /** One Tab stop: where it was, else the first selected node, else the first one read. */
  const placeStop = (): void => {
    if (stop === null || !circles.has(stop)) stop = scene.nodes.find((n) => n.selected)?.id ?? readingOrder(scene)[0]?.id ?? null;
    for (const [id, circle] of circles) circle.setAttribute('tabindex', id === stop ? '0' : '-1');
  };

  const nameNodes = (): void => {
    const usable = cfg('keyboard');
    svg.setAttribute('role', usable ? 'group' : 'img');
    svg.setAttribute('aria-label', opts.ariaLabel ?? `Graph of ${scene.nodes.length} nodes and ${scene.edges.length} edges`);
    if (!usable) return;
    const describe = opts.describe ?? describeNode;
    for (const node of scene.nodes) {
      const circle = circles.get(node.id)!;
      circle.setAttribute('role', 'button');
      circle.setAttribute('aria-label', describe(node, linksOf(scene, node.id)));
      if (cfg('selectMode') !== 'none') circle.setAttribute('aria-pressed', String(node.selected));
      circle.style.outline = 'none'; // the ring below is the focus mark, the same in every browser
    }
    placeStop();
  };

  const draw = (): void => {
    const focused = focusedNode();
    for (const g of [gGroups, gEdges, gNodes, gLabels, gFocus]) g.replaceChildren();
    circles = new Map();
    for (const g of scene.groups) {
      const { minX, minY, maxX, maxY } = g.box;
      const rect = el('rect', { x: minX, y: minY, width: maxX - minX, height: maxY - minY, rx: 14, fill: g.fill, stroke: g.stroke, 'data-group': g.name });
      const title = el('text', { x: minX + 10, y: minY + 16, 'font-size': 12, fill: g.stroke, 'pointer-events': 'none' });
      title.textContent = g.name;
      gGroups.append(rect, title);
    }
    for (const e of scene.edges) {
      // the arrowhead is a polygon in the edge's colour, not a marker: no id to collide across graphs, no `context-stroke` to support
      const head = e.directed ? arrowhead(e) : null;
      const shaft = head ? stopShort(e, head.cut) : e; // it stops where the head begins, so it does not poke through the tip
      const stroke = { stroke: e.stroke, 'stroke-width': e.width, opacity: e.opacity, 'data-edge': e.id };
      const line = shaft.bend.length === 0
        ? el('line', { x1: shaft.x1, y1: shaft.y1, x2: shaft.x2, y2: shaft.y2, ...stroke })
        : el('path', { d: `M${shaft.x1} ${shaft.y1} ${shaft.bend.length === 1 ? 'Q' : 'C'}${[...shaft.bend, { x: shaft.x2, y: shaft.y2 }].map((p) => `${p.x} ${p.y}`).join(' ')}`, fill: 'none', ...stroke });
      if (e.dashed) line.setAttribute('stroke-dasharray', '5 4');
      gEdges.appendChild(line);
      if (head) gEdges.appendChild(el('polygon', { points: headPoints(head.base ?? { x: shaft.x2, y: shaft.y2 }, { x: e.x2, y: e.y2 }), fill: e.stroke, opacity: e.opacity, 'pointer-events': 'none' }));
    }
    for (const n of scene.nodes) {
      const circle = el('circle', { cx: n.x, cy: n.y, r: n.r, fill: n.fill, stroke: n.stroke, 'stroke-width': n.selected ? 3 : 1.5, opacity: n.opacity, 'data-node': n.id });
      circles.set(n.id, circle);
      gNodes.appendChild(circle);
      if (n.label) {
        const text = el('text', { x: n.x, y: n.y + n.r + 13, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor', opacity: n.opacity });
        text.textContent = n.label;
        gLabels.appendChild(text);
      }
    }
    applyTransform();
    nameNodes();
    if (focused !== null) circles.get(circles.has(focused) ? focused : (stop ?? ''))?.focus({ preventScroll: true });
  };

  const rebuild = (): void => {
    scene = buildScene(current, { ...opts, selected: selection });
    (view as { scene: Scene }).scene = scene;
    draw();
  };

  const fit = (): void => {
    const { width, height } = size();
    transform = fitTransform(scene.bounds, width, height, cfg('padding'), limits());
    applyTransform();
  };

  const hitAt = (sx: number, sy: number): Hit => {
    const g = toGraph(transform, sx, sy);
    return hitTest(scene, g.x, g.y, cfg('touchRadius') / transform.k);
  };

  const snapshot = (): ViewSelection => ({ nodes: [...selection.nodes], edges: [...selection.edges] });
  const emitSelection = (): void => opts.onSelect?.(snapshot());
  const select = (hit: Hit): void => {
    const mode = cfg('selectMode');
    if (mode === 'none') return;
    const kind = hit && hit.kind !== 'group' ? hit.kind : null;
    const next = { nodes: new Set(mode === 'multiple' ? selection.nodes : []), edges: new Set(mode === 'multiple' ? selection.edges : []) };
    if (kind && hit) {
      const set = kind === 'node' ? next.nodes : next.edges;
      if (mode === 'multiple' && set.has(hit.id)) set.delete(hit.id);
      else set.add(hit.id);
    }
    const same = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));
    if (same(next.nodes, selection.nodes) && same(next.edges, selection.edges)) return;
    selection = next;
    rebuild();
    emitSelection();
  };

  const detach = attachGestures(svg, {
    ...{ get: () => transform, set: (t: Transform) => { transform = t; applyTransform(); } },
    get minZoom() { return cfg('minZoom'); },
    get maxZoom() { return cfg('maxZoom'); },
    get tapSlop() { return cfg('tapSlop'); },
    get tapMs() { return cfg('tapMs'); },
    get wheelSpeed() { return cfg('wheelSpeed'); },
    onTap: (sx, sy, event) => {
      const hit = hitAt(sx, sy);
      opts.onTap?.(hit, event);
      select(hit);
    },
    onHover: (sx, sy) => {
      const hit = hitAt(sx, sy);
      const id = hit ? `${hit.kind}:${hit.id}` : null;
      if (id === hovered) return;
      hovered = id;
      opts.onHover?.(hit);
    },
  });

  /** Pan the least that brings a node inside the padding. */
  const reveal = (node: SceneNode): void => {
    const { width, height } = size();
    const margin = cfg('padding') + node.r * transform.k;
    const within = (at: number, extent: number): number => (at < margin ? margin - at : at > extent - margin ? extent - margin - at : 0);
    const dx = within(node.x * transform.k + transform.x, width);
    const dy = within(node.y * transform.k + transform.y, height);
    if (dx === 0 && dy === 0) return;
    transform = { ...transform, x: transform.x + dx, y: transform.y + dy };
    applyTransform();
  };

  const zoomBy = (factor: number): void => {
    const { width, height } = size();
    transform = zoomAt(transform, factor, width / 2, height / 2, limits());
    applyTransform();
  };

  const onKey = (event: Event): void => {
    const e = event as KeyboardEvent;
    const id = focusedNode();
    if (!cfg('keyboard') || id === null || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const direction = ARROWS[e.key];
    if (direction || e.key === 'Home' || e.key === 'End') {
      const order = readingOrder(scene);
      const next = direction ? nodeToward(scene, id, direction) : order[e.key === 'Home' ? 0 : order.length - 1];
      if (next) circles.get(next.id)?.focus({ preventScroll: true });
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (!e.repeat) {
        const hit: Hit = { kind: 'node', id };
        opts.onTap?.(hit, e);
        select(hit);
      }
    } else if (e.key === 'Escape') {
      if (selection.nodes.size + selection.edges.size === 0 || cfg('selectMode') === 'none') return; // leave it to a dialog around us
      select(null);
    } else if (e.key === '+' || e.key === '=') zoomBy(KEY_ZOOM);
    else if (e.key === '-') zoomBy(1 / KEY_ZOOM);
    else if (e.key === '0') fit();
    else return;
    e.preventDefault();
  };
  svg.addEventListener('keydown', onKey);
  svg.addEventListener('focusin', (event) => {
    const id = focusedNode();
    if (id === null) return;
    stop = id;
    placeStop();
    // a mouse press focuses too: the ring is for the keyboard, where the browser can tell the two apart
    let visible = true;
    try {
      visible = (event.target as Element).matches(':focus-visible');
    } catch {
      /* no such selector here: show it */
    }
    ringAround(visible ? id : null);
    const node = scene.nodes.find((n) => n.id === id);
    if (visible && node) reveal(node);
  });
  svg.addEventListener('focusout', () => gFocus.replaceChildren());

  const view: SvgGraphView = {
    element: svg,
    scene,
    update(nextGraph, nextOptions) {
      const graphChanged = nextGraph !== undefined && nextGraph !== current;
      if (nextGraph) current = nextGraph;
      if (nextOptions) {
        opts = { ...opts, ...nextOptions };
        if (nextOptions.selected) selection = toSets(nextOptions.selected);
      }
      rebuild();
      if (graphChanged && cfg('autoFit')) fit();
    },
    getTransform: () => transform,
    setTransform(t) {
      if (!(Number.isFinite(t.k) && t.k > 0 && Number.isFinite(t.x) && Number.isFinite(t.y))) return; // a bad transform never recovers
      transform = t;
      applyTransform();
    },
    fit,
    getSelection: snapshot,
    setSelection(next) {
      selection = toSets(next);
      rebuild();
      emitSelection();
    },
    destroy() {
      detach();
      svg.remove();
    },
  };

  draw();
  if (cfg('autoFit')) fit();
  return view;
}
