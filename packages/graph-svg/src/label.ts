/**
 * Where the text of a scene goes and how much room it takes, with no DOM. The width is an estimate
 * from the number of characters (nothing here can measure a font), which is enough to keep the names
 * inside a fitted picture, also in one that is not on the page yet. `view.ts` draws by the same numbers.
 */

import type { Scene, SceneGroup, SceneNode } from './scene.js';
import { boundsOf, type Box } from './transform.js';

/** The font size of node labels and group titles, in graph units. */
export const TEXT_SIZE = 12;
/** How far a label's baseline is below its node's rim, and a group title's below and right of its box's corner. */
const LABEL_DROP = 13;
const TITLE_INSET = { x: 10, y: 16 };

/** The width of a character in font sizes: of an ordinary one, and of a full-width one (Chinese, Japanese, Korean, emoji). */
const CHARACTER_WIDTH = 0.6;
const FULL_WIDTH = 1;
/** Where the full-width characters begin in Unicode, near enough. */
const FULL_WIDTH_FROM = 0x1100;
/** How far letters such as `g` reach below the baseline, in font sizes. */
const DESCENT = 0.3;

/** The middle of the label's baseline. */
export const labelAt = (node: SceneNode): { x: number; y: number } => ({ x: node.x, y: node.y + node.r + LABEL_DROP });
/** The start of the title's baseline. */
export const titleAt = (group: SceneGroup): { x: number; y: number } => ({ x: group.box.minX + TITLE_INSET.x, y: group.box.minY + TITLE_INSET.y });

function textWidth(text: string): number {
  let width = 0;
  for (const character of text) width += character.codePointAt(0)! < FULL_WIDTH_FROM ? CHARACTER_WIDTH : FULL_WIDTH;
  return width * TEXT_SIZE;
}

/** The corners of a line of text that starts at `x`. */
const corners = (x: number, baseline: number, width: number): { x: number; y: number }[] => [{ x, y: baseline - TEXT_SIZE }, { x: x + width, y: baseline + DESCENT * TEXT_SIZE }];

/** The bounding box of the scene with its group titles and, unless `names` is false, its node labels: `scene.bounds` counts the shapes only. */
export function boundsWithText(scene: Scene, names = true): Box | null {
  const { bounds } = scene;
  if (!bounds) return null;
  const labels = scene.nodes.filter((n) => names && n.label).flatMap((n) => {
    const { x, y } = labelAt(n);
    const width = textWidth(n.label);
    return corners(x - width / 2, y, width);
  });
  const titles = scene.groups.flatMap((g) => {
    const { x, y } = titleAt(g);
    return corners(x, y, textWidth(g.name));
  });
  return boundsOf([{ x: bounds.minX, y: bounds.minY }, { x: bounds.maxX, y: bounds.maxY }, ...labels, ...titles]);
}
