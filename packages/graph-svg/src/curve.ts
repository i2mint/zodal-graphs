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
/** A loop reaches this many radii out of the node's centre (its control points do; the curve stays inside). */
const LOOP_REACH = 3.2;
/** A node drawn smaller than this still gets a loop that can be seen. */
const LOOP_MIN_RADIUS = 8;
/** How far the polyline of a curve may be from the curve, in graph units, and the most steps it takes to stay that near. */
const FLATNESS = 0.05;
const MAX_STEPS = 400;
const BISECTIONS = 20;

/** From rim to rim. `offset` is how far the middle of the edge is from the straight line, to the left of a walk from `a` to `b` as drawn (y down). Two nodes that touch get a line between their centres. */
export function courseBetween(a: Circle, b: Circle, offset = 0): EdgeCourse {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d <= a.r + b.r) return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, bend: [] };
  const ux = dx / d;
  const uy = dy / d;
  /** The point `along` the line from `a`, and `out` to its left. */
  const at = (along: number, out: number): Point => ({ x: a.x + ux * along + uy * out, y: a.y + uy * along - ux * out });
  if (!offset) return ends(at(a.r, 0), at(d - b.r, 0), []);
  // The control point stands over the middle of the free stretch between the rims, so it is outside both nodes
  // whatever their sizes; each end is on the rim facing it, so the edge leaves and arrives square to the rim.
  const fromA = a.r + (d - a.r - b.r) / 2;
  const fromB = d - fromA;
  const rise = (r: number, along: number, out: number): number => (r * out) / Math.sqrt(along * along + out * out);
  // the middle of a quadratic curve is a quarter of each end and half of the control point: find the height that puts it at `offset`
  const wanted = Math.abs(offset);
  let low = 0;
  let high = 2 * wanted;
  for (let i = 0; i < BISECTIONS; i++) {
    const out = (low + high) / 2;
    if ((rise(a.r, fromA, out) + rise(b.r, fromB, out)) / 4 + out / 2 > wanted) high = out;
    else low = out;
  }
  const out = ((low + high) / 2) * Math.sign(offset);
  const reach = (r: number, along: number): number => (r * along) / Math.sqrt(along * along + out * out);
  return ends(at(reach(a.r, fromA), rise(a.r, fromA, out)), at(d - reach(b.r, fromB), rise(b.r, fromB, out)), [at(fromA, out)]);
}

const ends = (from: Point, to: Point, bend: readonly Point[]): EdgeCourse => ({ x1: from.x, y1: from.y, x2: to.x, y2: to.y, bend });

/** A loop at the upper right of the node; its tip is `extra` further out than that of the first. Loops of one node share their two ends. */
export function loopAt(node: Circle, extra = 0): EdgeCourse {
  const at = (angle: number, distance: number): Point => ({ x: node.x + Math.sin(LOOP_AXIS + angle) * distance, y: node.y - Math.cos(LOOP_AXIS + angle) * distance });
  const reach = Math.max(node.r, LOOP_MIN_RADIUS) * LOOP_REACH + extra / (0.75 * Math.cos(LOOP_HALF_ANGLE)); // the tip of a cubic curve is three quarters of the way to its control points
  const from = at(-LOOP_HALF_ANGLE, node.r);
  const to = at(LOOP_HALF_ANGLE, node.r);
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y, bend: [at(-LOOP_HALF_ANGLE, reach), at(LOOP_HALF_ANGLE, reach)] };
}

const controlsOf = ({ x1, y1, x2, y2, bend }: EdgeCourse): Point[] => [{ x: x1, y: y1 }, ...bend, { x: x2, y: y2 }];

/** The point at `t` (0 to 1), and the control points of the part of the curve before it (de Casteljau, for any number of control points). */
function split(controls: Point[], t: number): { at: Point; before: Point[] } {
  const before = [controls[0]!];
  let points = controls;
  while (points.length > 1) {
    points = points.slice(1).map((p, j) => ({ x: points[j]!.x + (p.x - points[j]!.x) * t, y: points[j]!.y + (p.y - points[j]!.y) * t }));
    before.push(points[0]!);
  }
  return { at: points[0]!, before };
}

/** The edge as a polyline: its two ends when it is straight, points along the curve otherwise. */
export function edgePoints(course: EdgeCourse): Point[] {
  const controls = controlsOf(course);
  if (course.bend.length === 0) return controls;
  // the error of n steps is at most degree * (degree - 1) / 8 * (the sharpest turn of the control points) / n^2
  const turn = Math.max(...course.bend.map((p, i) => Math.hypot(controls[i]!.x - 2 * p.x + controls[i + 2]!.x, controls[i]!.y - 2 * p.y + controls[i + 2]!.y)));
  const degree = controls.length - 1;
  const half = Math.ceil(Math.sqrt((degree * (degree - 1) * turn) / 8 / FLATNESS) / 2);
  const steps = 2 * Math.max(1, Math.min(MAX_STEPS / 2, half || 1)); // even, so the middle of the curve is one of the points
  return Array.from({ length: steps + 1 }, (_, i) => pointAt(controls, i / steps));
}

/** The point at `t` of a quadratic (3 control points) or cubic (4) curve: what `split` finds, without its arrays (a hover follows many curves). */
function pointAt([a, b, c, d]: Point[], t: number): Point {
  const u = 1 - t;
  if (!d) return { x: u * u * a!.x + 2 * u * t * b!.x + t * t * c!.x, y: u * u * a!.y + 2 * u * t * b!.y + t * t * c!.y };
  const p = u * u * u;
  const q = 3 * u * u * t;
  const r = 3 * u * t * t;
  const s = t * t * t;
  return { x: p * a!.x + q * b!.x + r * c!.x + s * d.x, y: p * a!.y + q * b!.y + r * c!.y + s * d.y };
}

/** How far a point is from the segment between two others. */
function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  const ox = px - (x1 + t * dx);
  const oy = py - (y1 + t * dy);
  return Math.sqrt(ox * ox + oy * oy);
}

/** How far a point is from an edge, or `Infinity` when that is more than `reach`. */
export function distanceToCourse(course: EdgeCourse, x: number, y: number, reach: number): number {
  const { x1, y1, x2, y2, bend } = course;
  const direct = distanceToSegment(x, y, x1, y1, x2, y2);
  if (bend.length === 0) return direct <= reach ? direct : Infinity;
  // a cheap no, before the curve is followed: it is never further from the line between its ends than its control points
  // are, times the most weight they ever have together (2t(1-t) is at most a half, 3t(1-t) at most three quarters)
  let sag = 0;
  for (const p of bend) sag = Math.max(sag, distanceToSegment(p.x, p.y, x1, y1, x2, y2));
  sag *= bend.length === 1 ? 0.5 : 0.75;
  if (direct > reach + sag) return Infinity;
  const points = edgePoints(course);
  let nearest = Infinity;
  for (let i = 1; i < points.length; i++) nearest = Math.min(nearest, distanceToSegment(x, y, points[i - 1]!.x, points[i - 1]!.y, points[i]!.x, points[i]!.y));
  return nearest <= reach ? nearest : Infinity;
}

/** The same course, stopped where it is `distance` from its end (room for an arrowhead): what is left lies on the course. */
export function stopShort(course: EdgeCourse, distance: number): EdgeCourse {
  const { x1, y1, x2, y2, bend } = course;
  if (bend.length === 0) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    return { ...course, x2: x2 - ((x2 - x1) / d) * distance, y2: y2 - ((y2 - y1) / d) * distance };
  }
  const controls = controlsOf(course);
  let low = 0.5;
  let high = 1;
  for (let i = 0; i < BISECTIONS; i++) {
    const t = (low + high) / 2;
    const { at } = split(controls, t);
    if (Math.hypot(at.x - x2, at.y - y2) > distance) low = t;
    else high = t;
  }
  const { before } = split(controls, (low + high) / 2);
  return ends(before[0]!, before.at(-1)!, before.slice(1, -1));
}
