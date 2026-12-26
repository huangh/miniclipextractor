import type { Point } from './types';

export interface RotatedRect {
  cx: number;
  cy: number;
  /** Length along `angle`; always the reading direction, so never tilted past 45 degrees. */
  width: number;
  height: number;
  angle: number;
}

function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (pts: Point[]) => {
    const chain: Point[] = [];
    for (const p of pts) {
      while (chain.length >= 2 && cross(chain[chain.length - 2], chain[chain.length - 1], p) <= 0) {
        chain.pop();
      }
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Smallest rectangle around the points: one of its sides lies on a hull edge. */
export function minAreaRect(points: Point[]): RotatedRect {
  const hull = convexHull(points);
  let best: RotatedRect | null = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    let angle = Math.atan2(b.y - a.y, b.x - a.x);
    // Any edge direction gives the same rectangle, so use the most level one.
    angle -= Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of hull) {
      const u = p.x * cos + p.y * sin;
      const v = -p.x * sin + p.y * cos;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const width = maxU - minU;
    const height = maxV - minV;
    if (!best || width * height < best.width * best.height) {
      const u = (minU + maxU) / 2;
      const v = (minV + maxV) / 2;
      best = { cx: u * cos - v * sin, cy: u * sin + v * cos, width, height, angle };
    }
  }
  return best ?? { cx: 0, cy: 0, width: 0, height: 0, angle: 0 };
}

export function corners(r: RotatedRect): [Point, Point, Point, Point] {
  const cos = Math.cos(r.angle);
  const sin = Math.sin(r.angle);
  const at = (u: number, v: number): Point => ({
    x: r.cx + u * cos - v * sin,
    y: r.cy + u * sin + v * cos,
  });
  const w = r.width / 2;
  const h = r.height / 2;
  return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)];
}
