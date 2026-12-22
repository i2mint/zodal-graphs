/**
 * Getting about a scene without a pointer, with no DOM: the order the nodes are read in, the node
 * an arrow key leads to, and the words that describe a node and what it is joined to (for a screen
 * reader, which cannot see the lines).
 */

import type { Scene, SceneNode } from './scene.js';

export type Direction = 'left' | 'right' | 'up' | 'down';

const HEADINGS: Record<Direction, { x: number; y: number }> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };
/** How much a step sideways counts against a step ahead. */
const SIDEWAYS_COST = 2;
/** The most neighbours named before the rest are counted. */
const MOST_NAMED = 5;

/** The nodes top to bottom, then left to right. */
export function readingOrder(scene: Scene): SceneNode[] {
  return [...scene.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** The node an arrow leads to from `from`: the nearest one that way, straight ahead preferred; `undefined` at the edge of the graph. */
export function nodeToward(scene: Scene, from: string, direction: Direction): SceneNode | undefined {
  const at = scene.nodes.find((n) => n.id === from);
  if (!at) return undefined;
  const heading = HEADINGS[direction];
  let best: SceneNode | undefined;
  let bestCost = Infinity;
  for (const node of scene.nodes) {
    const [dx, dy] = [node.x - at.x, node.y - at.y];
    const ahead = dx * heading.x + dy * heading.y;
    if (ahead <= 0) continue;
    const cost = ahead + SIDEWAYS_COST * Math.abs(dx * heading.y - dy * heading.x);
    if (cost < bestCost) [best, bestCost] = [node, cost];
  }
  return best;
}

/** The names of the nodes a node is joined to: the ones it points to, the ones that point to it, and the ones joined without a direction. */
export interface NodeLinks {
  to: string[];
  from: string[];
  with: string[];
}

export function linksOf(scene: Scene, id: string): NodeLinks {
  const names = new Map(scene.nodes.map((n) => [n.id, n.label || n.id]));
  const found = { to: new Set<string>(), from: new Set<string>(), with: new Set<string>() };
  for (const edge of scene.edges) {
    if (edge.source === id) (edge.directed ? found.to : found.with).add(edge.target);
    if (edge.target === id) (edge.directed ? found.from : found.with).add(edge.source);
  }
  const named = (ids: Set<string>): string[] => [...ids].map((other) => names.get(other) ?? other);
  return { to: named(found.to), from: named(found.from), with: named(found.with) };
}

/** The default description of a node: "Ada. To Bo, Drum. From Cairo." */
export function describeNode(node: SceneNode, links: NodeLinks): string {
  const list = (names: string[]): string => (names.length > MOST_NAMED ? `${names.slice(0, MOST_NAMED).join(', ')} and ${names.length - MOST_NAMED} more` : names.join(', '));
  const parts = [node.label || node.id, ...(['to', 'from', 'with'] as const).filter((way) => links[way].length > 0).map((way) => `${way[0]!.toUpperCase()}${way.slice(1)} ${list(links[way])}`)];
  return `${parts.join('. ')}.`;
}
