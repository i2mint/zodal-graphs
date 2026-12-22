/**
 * The course of an edge: a straight line, a bow (one of several edges between the same two nodes),
 * or a loop (an edge from a node to itself). Pure geometry: where the edge starts and ends on the
 * rims, and the control points in between; `edgePoints` turns any of them into a polyline, which is
 * all that the bounds and the hit test need.
 */

export interface Point {
  x: number;
  y: number;
}

interface Circle extends Point {
  r: number;
}

export interface EdgeCourse {
  /** The two ends, already pulled back to the rim of each node. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** The control points between the ends: none is a straight line, one a quadratic curve, two a cubic one (a loop). */
  bend: readonly Point[];
}

/** A loop points up and to the right, clear of the label below and of edges that come straight down or across. */
const LOOP_AXIS = Math.PI / 4;
/** Half the angle at the node between the two ends of a loop, and between its two control points. */
const LOOP_HALF_ANGLE = Math.PI / 7;
/** A loop reaches this many radii out of the node's centre (its control points do; the curve stays inside), and each further loop one gap more. */
const LOOP_REACH = 3.2;
/** A node drawn smaller than this still gets a loop that can be seen. */
const LOOP_MIN_RADIUS = 8;
const CURVE_STEPS = 20;

const towards = (from: Circle, to: Point): Point => {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: from.x + ((to.x - from.x) / d) * from.r, y: from.y + ((to.y - from.y) / d) * from.r };
};

/** From rim to rim. `offset` is how far the middle of the edge is from the straight line, to the left of a walk from `a` to `b` as drawn (y down). Two nodes that touch get a line between their centres. */
export function courseBetween(a: Circle, b: Circle, offset = 0): EdgeCourse {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d <= a.r + b.r) return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, bend: [] };
  const out = (distance: number): Point => ({ x: (a.x + b.x) / 2 + (dy / d) * distance, y: (a.y + b.y) / 2 - (dx / d) * distance });
  // the middle of a quadratic curve is half as far out as its control point, plus half as far as its ends are
  const aim = out(2 * offset);
  const from = towards(a, offset ? aim : b);
  const to = towards(b, offset ? aim : a);
  const endsOut = ((from.x + to.x - a.x - b.x) * dy - (from.y + to.y - a.y - b.y) * dx) / d / 2;
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y, bend: offset ? [out(2 * offset - endsOut)] : [] };
}

/** A loop at the upper right of the node; `extra` makes it reach further out than the one before. */
export function loopAt(node: Circle, extra = 0): EdgeCourse {
  const at = (angle: number, distance: number): Point => ({ x: node.x + Math.sin(LOOP_AXIS + angle) * distance, y: node.y - Math.cos(LOOP_AXIS + angle) * distance });
  const reach = Math.max(node.r, LOOP_MIN_RADIUS) * LOOP_REACH + extra;
  const from = at(-LOOP_HALF_ANGLE, node.r);
  const to = at(LOOP_HALF_ANGLE, node.r);
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y, bend: [at(-LOOP_HALF_ANGLE, reach), at(LOOP_HALF_ANGLE, reach)] };
}

/** The edge as a polyline: its two ends when it is straight, points along the curve otherwise. */
export function edgePoints({ x1, y1, x2, y2, bend }: EdgeCourse): Point[] {
  const controls = [{ x: x1, y: y1 }, ...bend, { x: x2, y: y2 }];
  if (bend.length === 0) return controls;
  return Array.from({ length: CURVE_STEPS + 1 }, (_, i) => {
    const t = i / CURVE_STEPS;
    let points = controls; // de Casteljau: any number of control points
    while (points.length > 1) points = points.slice(1).map((p, j) => ({ x: points[j]!.x + (p.x - points[j]!.x) * t, y: points[j]!.y + (p.y - points[j]!.y) * t }));
    return points[0]!;
  });
}
