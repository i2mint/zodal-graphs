/**
 * The plain-DOM renderer: `createSvgGraph(container, graph, options)` draws the scene as one SVG
 * (groups behind, edges, nodes, labels) with no framework, and returns a handle to update it, move
 * the view, read the selection and tear it down. Pan, pinch, wheel-zoom and tap come from
 * `attachGestures`; what is under a tap comes from the pure `hitTest`. Everything the page can
 * change goes through `update`, which redraws from the scene (a few hundred nodes is cheap; the
 * view transform is one `transform` attribute, so panning and zooming never rebuild the scene).
 *
 * Without a pointer: the nodes are buttons with one Tab stop between them. Arrows move to the next
 * node that way (panning to it), PageUp and PageDown to the previous and next in reading order (so
 * every node can be reached), Home and End to the first and last, Enter or Space taps, Escape
 * clears the selection, `+` `-` zoom and `0` fits. Each node's name says what it is joined to
 * (`navigate.ts`). `keyboard: false` draws a plain picture instead.
 */

import type { CanonicalGraph } from '@zodal/graph-core';
import { attachGestures } from './gestures.js';
import { stopShort, type Point } from './curve.js';
import { hitTest, type Hit } from './hit.js';
import { boundsWithText, labelAt, titleAt, TEXT_SIZE } from './label.js';
import { allLinks, describeNode, nodeToward, readingOrder, type Direction, type NodeLinks } from './navigate.js';
import { buildScene, placeNodes, type Scene, type SceneEdge, type SceneNode, type SceneOptions } from './scene.js';
import { fitTransform, isUsable, toGraph, zoomAt, IDENTITY, type Box, type Transform, type ZoomLimits } from './transform.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** What is selected: node ids and edge ids are separate (the shape of `GraphSelection` in `@zodal/graph-core`). */
export interface ViewSelection {
  nodes: string[];
  edges: string[];
}

export interface SvgGraphOptions extends SceneOptions {
  /** Called with what a tap landed on (`null` for empty space). */
  onTap?: (hit: Hit, event: Event) => void;
  /** Called when the pointer moves over a different element, with `null` for none and when it leaves the picture (a mouse only). */
  onHover?: (hit: Hit) => void;
  /** Tapping a node toggles it in the selection (`'single'`: it replaces it). Default `'single'`; `'none'` leaves selection to the caller. */
  selectMode?: 'single' | 'multiple' | 'none';
  /** Called whenever the selection changes, by a tap, a key or `setSelection`. Not when it stays the same, so two views may pass theirs on to each other. */
  onSelect?: (selection: ViewSelection) => void;
  /** Zoom limits. By default the user can zoom out to 0.05, or as far as `fit` had to go to show the whole graph. */
  minZoom?: number;
  maxZoom?: number;
  /** Space around the graph when fitted, in px; at most a quarter of the picture on each side. */
  padding?: number;
  /** Fit the graph into view (see `fit`) on creation and whenever the graph changes. Default `true`; with `false`, only `fit()` does. */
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
  /**
   * Redraw with a new graph and / or options (merged over the last). What is selected stays selected, also while it is not in the graph.
   * The layout runs again for a graph (also for the same one), for a changed `layout`, `layoutOptions`, `positions` or `groupBy`, and
   * for `update()` with nothing, which is the call to make after changing the graph in place. Not for a style or a selection.
   */
  update(graph?: CanonicalGraph, options?: Partial<SvgGraphOptions>): void;
  getTransform(): Transform;
  setTransform(t: Transform): void;
  /**
   * Fit the whole graph into the view, at most at 1.5 times its size: a small graph is not blown up (zooming in further, up
   * to `maxZoom`, is the user's). The names count too (their width is estimated), but never shrink the graph to a zoom that
   * hides them (`labelMinZoom`): of names too long for the picture, a part is shown.
   * It is done again when the picture changes size (a hidden tab is shown, a phone is turned), until the user or
   * `setTransform` moves the view. To keep a fitted view as it is: `view.setTransform(view.getTransform())`.
   */
  fit(): void;
  getSelection(): ViewSelection;
  /** Select exactly these, and tell `onSelect` if that is a change. An id that is not in the graph is kept. */
  setSelection(selection: { nodes?: Iterable<string>; edges?: Iterable<string> }): void;
  destroy(): void;
}

const DEFAULTS = {
  selectMode: 'single' as 'single' | 'multiple' | 'none',
  minZoom: 0.05, // for the user; a fit goes as far as the graph needs, unless the page sets a limit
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

/** The options that the places of the nodes depend on. */
const LAYOUT_OPTIONS = ['layout', 'layoutOptions', 'positions', 'groupBy'] as const;

/** The most of the picture's width or height that `padding` may take on each side. */
const MOST_PADDING = 1 / 4;
/** The largest scale a fit chooses. */
const MAX_FIT_ZOOM = 1.5;

const ARROWS: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
/** How much one press of `+` or `-` zooms. */
const KEY_ZOOM = 1.25;
/** How far the focus ring stands off its node, and the least radius it is drawn with, in screen px (it must be seen at any zoom). */
const RING_GAP = 4;
const RING_LEAST = 8;
/** The width of a node's outline, in graph units. */
const STROKE = 1.5;
const SELECTED_STROKE = 3;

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

interface Selection {
  nodes: Set<string>;
  edges: Set<string>;
}
const sameIds = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every((id) => b.has(id));

export function createSvgGraph(container: Element, graph: CanonicalGraph, options: SvgGraphOptions = {}): SvgGraphView {
  const doc = options.document ?? container.ownerDocument;
  const el = <K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
    const node = doc.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };

  let current = graph;
  let opts: SvgGraphOptions = { ...options };
  const toSets = (x: { nodes?: Iterable<string>; edges?: Iterable<string> } | undefined): Selection => ({ nodes: new Set([...(x?.nodes ?? [])].map(String)), edges: new Set([...(x?.edges ?? [])].map(String)) });
  let selection = toSets(options.selected);
  let transform: Transform = IDENTITY;
  let hovered: string | null = null;
  let destroyed = false;
  /** An option, or its default where it is not given (`NaN` counts as not given). */
  const cfg = <K extends keyof typeof DEFAULTS>(key: K): (typeof DEFAULTS)[K] => (Number.isNaN(opts[key]) ? DEFAULTS[key] : (opts[key] ?? DEFAULTS[key])) as (typeof DEFAULTS)[K];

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
  /** The node the ring is around, and whether the focus is being put back after a redraw (the view then stays put). */
  let ringed: string | null = null;
  let restoring = false;
  /** Whether the picture itself holds the focus because we put it there (an empty graph has no node to). */
  let parked = false;
  /** The page's own `tabindex` on the picture, while ours is in its place. */
  let ownTabindex: string | null = null;
  /** When and where a pointer last tapped, and the node it tapped. */
  let tappedAt = -Infinity;
  let tapped: string | null = null;
  let tappedPoint: { x: number; y: number } | null = null;
  svg.append(world);
  container.appendChild(svg);

  /** Where the nodes are, until the graph or an option of the layout changes: a tap must not run it again, since an engine that starts at random would move them all. */
  let places = placeNodes(current, opts);
  /** A node that was added in place, or whose entry in `positions` was changed in place. */
  const isMisplaced = (id: string): boolean => {
    if (!Object.hasOwn(places, id)) return true;
    const given = opts.positions?.[id];
    return Number.isFinite(given?.x) && Number.isFinite(given?.y) && (given!.x !== places[id]!.x || given!.y !== places[id]!.y);
  };
  const sceneNow = (): Scene => {
    if (current.nodes.some((n) => isMisplaced(String(n.id)))) places = placeNodes(current, opts);
    return buildScene(current, { ...opts, layout: { algorithm: 'preset' }, positions: places, selected: selection });
  };
  let scene: Scene = sceneNow();

  /** The room there is to draw in, and whether the page gives it any yet (in a hidden tab, or off the page, a guess stands in). */
  const size = (): { width: number; height: number; known: boolean } => {
    // The svg's, not the container's, which counts its padding and border. The client size is that of the layout: a panel that
    // opens with a CSS scale has it from the start. Where there is none, what is on the screen.
    const r = svg.getBoundingClientRect();
    const width = svg.clientWidth || r.width;
    const height = svg.clientHeight || r.height;
    return { width: width || Number(svg.getAttribute('data-width')) || 800, height: height || Number(svg.getAttribute('data-height')) || 600, known: width > 0 && height > 0 };
  };
  /** The scale of the last fit, which may be below the least that the user can zoom out to. */
  let fittedZoom = Infinity;
  const isMinZoomSet = (): boolean => typeof opts.minZoom === 'number' && !Number.isNaN(opts.minZoom);
  /** Never above the present scale, which the page may have set: zooming out must not jump in. */
  const limits = (): ZoomLimits => ({ minZoom: isMinZoomSet() ? cfg('minZoom') : Math.min(cfg('minZoom'), fittedZoom, transform.k), maxZoom: cfg('maxZoom') });

  const applyTransform = (): void => {
    world.setAttribute('transform', `translate(${transform.x} ${transform.y}) scale(${transform.k})`);
    gLabels.setAttribute('display', transform.k >= cfg('labelMinZoom') ? 'inline' : 'none');
    sizeRing();
  };

  /** Every change of the view goes through here: one that cannot be drawn is refused. */
  const setView = (t: Transform): void => {
    if (!isUsable(t)) return;
    transform = t;
    applyTransform();
  };
  /** The view that the user or the page has chosen: it stays, whatever size the picture gets. */
  const moveTo = (t: Transform): void => {
    if (isUsable(t)) stopFollowing();
    setView(t);
  };

  /** The node with the keyboard focus, if it is one of this graph's. */
  const focusedNode = (): string | null => {
    const active = (svg.getRootNode() as Document | ShadowRoot).activeElement;
    return active && gNodes.contains(active) ? active.getAttribute('data-node') : null;
  };

  const ringAround = (id: string | null): void => {
    ringed = id;
    gFocus.replaceChildren();
    const node = scene.nodes.find((n) => n.id === id);
    if (node) gFocus.appendChild(el('circle', { cx: node.x, cy: node.y, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
    sizeRing();
  };

  const sizeRing = (): void => {
    const node = scene.nodes.find((n) => n.id === ringed);
    if (!node) return;
    const edge = node.r + (node.selected ? SELECTED_STROKE : STROKE) / 2; // the outside of the node's outline, which zooms with it
    gFocus.firstElementChild?.setAttribute('r', String(Math.max(edge * transform.k + RING_GAP, RING_LEAST) / transform.k));
  };

  /** One Tab stop: where it was, else the first selected node, else the first one read. */
  const placeStop = (): void => {
    if (stop === null || !circles.has(stop)) stop = scene.nodes.find((n) => n.selected)?.id ?? readingOrder(scene)[0]?.id ?? null;
    for (const [id, circle] of circles) circle.setAttribute('tabindex', id === stop ? '0' : '-1');
  };

  const nameNodes = (): void => {
    const usable = cfg('keyboard');
    // the buttons carry the names: the drawn labels would only say them again
    if (usable) gLabels.setAttribute('aria-hidden', 'true');
    else gLabels.removeAttribute('aria-hidden');
    svg.setAttribute('role', usable ? 'group' : 'img');
    svg.setAttribute('aria-label', opts.ariaLabel ?? `Graph of ${scene.nodes.length} nodes and ${scene.edges.length} edges`);
    if (!usable) return;
    const describe = opts.describe ?? describeNode;
    const links = allLinks(scene);
    for (const node of scene.nodes) {
      const circle = circles.get(node.id)!;
      circle.setAttribute('role', 'button');
      circle.setAttribute('aria-label', describe(node, links.get(node.id)!));
      if (cfg('selectMode') !== 'none') circle.setAttribute('aria-pressed', String(node.selected));
      circle.style.outline = 'none'; // the ring below is the focus mark, the same in every browser
      // On the nodes, not on the picture: Chromium makes an SVG element that listens for the focus a Tab stop.
      circle.addEventListener('focus', onNodeFocus);
      circle.addEventListener('blur', onNodeBlur);
    }
    placeStop();
  };

  function onNodeFocus(event: FocusEvent): void {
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
    if (visible && node && !restoring) reveal(node);
  }
  function onNodeBlur(): void {
    ringAround(null);
  }

  const unpark = (): void => {
    if (!parked) return;
    parked = false;
    svg.removeEventListener('focusout', onParkedBlur);
    if (svg.getAttribute('tabindex') !== '-1') return; // the page has set its own since
    if (ownTabindex === null) svg.removeAttribute('tabindex');
    else svg.setAttribute('tabindex', ownTabindex);
  };

  function onParkedBlur(): void {
    // Not when it is the window that lost it: the picture gets it back with the window, and still has it for the document.
    if ((svg.getRootNode() as Document | ShadowRoot).activeElement !== svg) unpark();
  }

  const draw = (): void => {
    // an empty graph has no node to hold the focus: the picture keeps it until there is one again
    const held = parked && (svg.getRootNode() as Document | ShadowRoot).activeElement === svg;
    const focused = focusedNode();
    for (const g of [gGroups, gEdges, gNodes, gLabels, gFocus]) g.replaceChildren();
    circles = new Map();
    for (const g of scene.groups) {
      const { minX, minY, maxX, maxY } = g.box;
      const rect = el('rect', { x: minX, y: minY, width: maxX - minX, height: maxY - minY, rx: 14, fill: g.fill, stroke: g.stroke, 'data-group': g.name });
      const title = el('text', { ...titleAt(g), 'font-size': TEXT_SIZE, fill: g.stroke, 'pointer-events': 'none' });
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
      const circle = el('circle', { cx: n.x, cy: n.y, r: n.r, fill: n.fill, stroke: n.stroke, 'stroke-width': n.selected ? SELECTED_STROKE : STROKE, opacity: n.opacity, 'data-node': n.id });
      circles.set(n.id, circle);
      gNodes.appendChild(circle);
      if (n.label) {
        const text = el('text', { ...labelAt(n), 'text-anchor': 'middle', 'font-size': TEXT_SIZE, fill: 'currentColor', opacity: n.opacity });
        text.textContent = n.label;
        gLabels.appendChild(text);
      }
    }
    applyTransform();
    nameNodes();
    if (!cfg('keyboard') || (focused === null && !held)) return;
    const id = focused !== null && circles.has(focused) ? focused : stop;
    const next = circles.get(id ?? '');
    if (next) {
      restoring = id === focused; // the same node: the view stays. Another one must be brought into it.
      next.focus({ preventScroll: true });
      restoring = false;
      unpark();
    } else {
      if (!parked) ownTabindex = svg.getAttribute('tabindex');
      parked = true;
      svg.addEventListener('focusout', onParkedBlur);
      svg.setAttribute('tabindex', '-1');
      svg.focus({ preventScroll: true });
      if ((svg.getRootNode() as Document | ShadowRoot).activeElement !== svg) unpark(); // it is hidden: it takes no focus
    }
  };

  const rebuild = (): void => {
    scene = sceneNow();
    (view as { scene: Scene }).scene = scene;
    draw();
  };

  /** While the view is as `fit` left it, it is fitted again when the picture changes size: a tab is shown, a panel opens, a phone is turned. */
  let sizeWatch: ResizeObserver | null = null;
  /** The node that the focus brought into view since the last `fit()`: a change of size keeps it there, also when the focus has gone on to the panel that it opened. */
  let revealed: string | null = null;
  const stopFollowing = (): void => {
    sizeWatch?.disconnect();
    sizeWatch = null;
  };
  const followSize = (): void => {
    const Observer = (doc.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver;
    if (sizeWatch || destroyed || !Observer) return;
    sizeWatch = new Observer(() => {
      if (!size().known) return; // hidden again, it keeps its view
      const id = revealed;
      fit();
      const node = scene.nodes.find((n) => n.id === id);
      if (node) reveal(node);
    });
    sizeWatch.observe(svg);
  };

  const paddingIn = (width: number, height: number): number => Math.min(cfg('padding'), MOST_PADDING * width, MOST_PADDING * height);

  const fit = (): void => {
    revealed = null;
    const { width, height } = size();
    const { maxZoom } = limits();
    const minZoom = isMinZoomSet() ? cfg('minZoom') : Number.MIN_VALUE;
    const padding = paddingIn(width, height);
    const showing = (box: Box | null, zooms: ZoomLimits): Transform => fitTransform(box, width, height, padding, zooms);
    const upTo = (most: number): ZoomLimits => ({ minZoom, maxZoom: Math.max(minZoom, Math.min(maxZoom, most)) });
    const needs = (box: Box | null): number => showing(box, { minZoom: Number.MIN_VALUE, maxZoom: Infinity }).k;
    const withNames = boundsWithText(scene);
    const withTitles = boundsWithText(scene, false);
    // Text that would need a smaller scale than there may be is left out, so that it pushes no node out: a part of it is shown.
    // For names that is also the scale that hides them; group titles are never hidden. Only shapes take a fit below the default `minZoom`.
    const least = Math.max(cfg('minZoom'), cfg('labelMinZoom'));
    if (needs(withNames) < least) setView(showing(needs(withTitles) < cfg('minZoom') ? scene.bounds : withTitles, upTo(Math.min(MAX_FIT_ZOOM, least))));
    else setView(showing(withNames, upTo(MAX_FIT_ZOOM)));
    fittedZoom = transform.k;
    followSize();
  };

  const hitAt = (sx: number, sy: number): Hit => {
    const g = toGraph(transform, sx, sy);
    return hitTest(scene, g.x, g.y, cfg('touchRadius') / transform.k);
  };

  /** Make `next` the selection, redraw and tell the caller; nothing when it is the selection already. */
  const changeSelection = (next: Selection): void => {
    if (sameIds(next.nodes, selection.nodes) && sameIds(next.edges, selection.edges)) return;
    selection = next;
    rebuild();
    opts.onSelect?.(snapshot());
  };
  const snapshot = (): ViewSelection => ({ nodes: [...selection.nodes], edges: [...selection.edges] });
  /** Whether what was hit is still drawn: `onTap` may have changed the graph since. */
  const isDrawn = ({ kind, id }: NonNullable<Hit>): boolean => (kind === 'node' ? circles.has(id) : kind === 'edge' ? scene.edges.some((e) => e.id === id) : scene.groups.some((g) => g.name === id));
  const select = (hit: Hit): void => {
    const mode = cfg('selectMode');
    if (mode === 'none' || destroyed || (hit && !isDrawn(hit))) return;
    const kind = hit && hit.kind !== 'group' ? hit.kind : null;
    const next = { nodes: new Set(mode === 'multiple' ? selection.nodes : []), edges: new Set(mode === 'multiple' ? selection.edges : []) };
    if (kind && hit) {
      const set = kind === 'node' ? next.nodes : next.edges;
      if (mode === 'multiple' && set.has(hit.id)) set.delete(hit.id);
      else set.add(hit.id);
    }
    changeSelection(next);
  };
  /** A tap, however it was made: the caller hears of it, then it selects. */
  const answerTap = (hit: Hit, event: Event): void => {
    opts.onTap?.(hit, event);
    select(hit);
  };

  const detach = attachGestures(svg, {
    get: () => transform,
    set: moveTo,
    get minZoom() { return limits().minZoom; },
    get maxZoom() { return limits().maxZoom; },
    get tapSlop() { return cfg('tapSlop'); },
    get tapMs() { return cfg('tapMs'); },
    get wheelSpeed() { return cfg('wheelSpeed'); },
    onTap: (sx, sy, event) => {
      const hit = hitAt(sx, sy);
      tappedAt = Date.now();
      tapped = hit?.kind === 'node' ? hit.id : null;
      const { clientX: x, clientY: y } = event as PointerEvent;
      tappedPoint = { x, y };
      answerTap(hit, event);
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
    revealed = node.id;
    const { width, height } = size();
    const margin = paddingIn(width, height) + node.r * transform.k;
    const within = (at: number, extent: number): number => (at < margin ? margin - at : at > extent - margin ? extent - margin - at : 0);
    const dx = within(node.x * transform.k + transform.x, width);
    const dy = within(node.y * transform.k + transform.y, height);
    if (dx === 0 && dy === 0) return;
    setView({ ...transform, x: transform.x + dx, y: transform.y + dy }); // not a view that the user has chosen: the focus also comes by itself, when a dialog opens
  };

  const zoomBy = (factor: number): void => {
    const { width, height } = size();
    moveTo(zoomAt(transform, factor, width / 2, height / 2, limits()));
  };

  const onKey = (event: Event): void => {
    const e = event as KeyboardEvent;
    const id = focusedNode();
    if (!cfg('keyboard') || id === null || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const direction = ARROWS[e.key];
    const step = { PageUp: -1, PageDown: 1 }[e.key];
    if (direction || step !== undefined || e.key === 'Home' || e.key === 'End') {
      const order = [...new Map(readingOrder(scene).map((n) => [n.id, n])).values()]; // each id once, or a step from a repeated one leads back to it
      const at = order.findIndex((n) => n.id === id);
      const next = direction ? nodeToward(scene, id, direction) : order[step !== undefined ? at + step : e.key === 'Home' ? 0 : order.length - 1];
      if (next) circles.get(next.id)?.focus({ preventScroll: true });
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (!e.repeat) answerTap({ kind: 'node', id }, e);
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
  svg.addEventListener('pointerleave', (event) => {
    if (hovered === null || destroyed || event.pointerType === 'touch') return; // a finger that lifts leaves too, the mouse does not
    hovered = null;
    opts.onHover?.(null);
  });
  // A screen reader or voice control may press a button with a click alone. A pointer's click has a count
  // (`detail`) and is the gestures' tap already.
  svg.addEventListener('click', (event) => {
    const target = event.target as Element;
    const id = gNodes.contains(target) ? target.getAttribute('data-node') : null;
    if (!cfg('keyboard') || id === null || (event as MouseEvent).detail !== 0) return;
    // some assistive tools send the pointer events and then such a click: the tap has been answered, also when
    // the answer moved another node to that point
    const { clientX, clientY } = event as MouseEvent;
    const isThere = tappedPoint?.x === clientX && tappedPoint.y === clientY;
    if ((id === tapped || isThere) && Date.now() - tappedAt < cfg('tapMs')) return;
    answerTap({ kind: 'node', id }, event);
  });
  const view: SvgGraphView = {
    element: svg,
    scene,
    update(nextGraph, nextOptions) {
      const graphChanged = nextGraph !== undefined && nextGraph !== current;
      if (nextGraph) current = nextGraph;
      const previous = opts;
      if (nextOptions) {
        if (cfg('autoFit') && nextOptions.autoFit === false) stopFollowing();
        opts = { ...opts, ...nextOptions };
        if (nextOptions.selected) selection = toSets(nextOptions.selected);
      }
      if (nextGraph || !nextOptions || LAYOUT_OPTIONS.some((key) => opts[key] !== previous[key])) places = placeNodes(current, opts);
      rebuild();
      if (graphChanged && cfg('autoFit')) fit();
    },
    getTransform: () => transform,
    setTransform: moveTo,
    fit,
    getSelection: snapshot,
    setSelection(next) {
      changeSelection(toSets(next));
    },
    destroy() {
      destroyed = true;
      stopFollowing();
      detach();
      svg.remove();
    },
  };

  draw();
  if (cfg('autoFit')) fit();
  return view;
}
