import { corners, minAreaRect, type RotatedRect } from './geometry';
import type { Pixels, Point, ReadOptions, TextLine } from './types';

/** Runs one model: takes a 1x3xHxW input, returns the output and its shape. */
export type RunModel = (
  data: Float32Array,
  dims: [number, number, number, number],
) => Promise<{ data: Float32Array; dims: readonly number[] }>;

const DET_THRESHOLD = 0.3;
const DET_BOX_SCORE = 0.5;
const DET_MIN_SIDE = 4;
// The detector marks a shrunken core of each line; this grows it back.
const UNCLIP_RATIO = 1.6;

const REC_HEIGHT = 48;
const REC_MIN_WIDTH = 160;
const REC_MAX_WIDTH = 960;

// The models were trained on blue-green-red channel order.
const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i));
// Order of PaddleOCR's en_dict.txt, after the CTC blank at index 0.
const CHARSET = ['', ...range(0x30, 0x7e), ...range(0x21, 0x2f), ' ', ' '];

/**
 * Samples a rotated rectangle into a planar BGR tensor. Averages a grid of
 * samples per output pixel when shrinking, so thin strokes survive.
 */
function sample(
  image: Pixels,
  rect: RotatedRect,
  outW: number,
  outH: number,
  tensor: Float32Array,
  stride: number,
  mean: number[],
  std: number[],
): void {
  const { data, width, height } = image;
  const cos = Math.cos(rect.angle);
  const sin = Math.sin(rect.angle);
  const stepU = rect.width / outW;
  const stepV = rect.height / outH;
  const nU = Math.min(4, Math.max(1, Math.round(stepU)));
  const nV = Math.min(4, Math.max(1, Math.round(stepV)));
  const plane = stride * outH;
  const scale = 1 / (255 * nU * nV);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < nV; j++) {
        const v = (y + (j + 0.5) / nV) * stepV - rect.height / 2;
        for (let i = 0; i < nU; i++) {
          const u = (x + (i + 0.5) / nU) * stepU - rect.width / 2;
          const sx = Math.min(width - 1, Math.max(0, rect.cx + u * cos - v * sin - 0.5));
          const sy = Math.min(height - 1, Math.max(0, rect.cy + u * sin + v * cos - 0.5));
          const x0 = sx | 0;
          const y0 = sy | 0;
          const fx = sx - x0;
          const fy = sy - y0;
          const right = x0 + 1 < width ? 4 : 0;
          const down = y0 + 1 < height ? width * 4 : 0;
          const p = (y0 * width + x0) * 4;
          const w00 = (1 - fx) * (1 - fy);
          const w10 = fx * (1 - fy);
          const w01 = (1 - fx) * fy;
          const w11 = fx * fy;
          const q = p + down;
          r += data[p] * w00 + data[p + right] * w10 + data[q] * w01 + data[q + right] * w11;
          g += data[p + 1] * w00 + data[p + right + 1] * w10 + data[q + 1] * w01 + data[q + right + 1] * w11;
          b += data[p + 2] * w00 + data[p + right + 2] * w10 + data[q + 2] * w01 + data[q + right + 2] * w11;
        }
      }
      const o = y * stride + x;
      tensor[o] = (b * scale - mean[0]) / std[0];
      tensor[o + plane] = (g * scale - mean[1]) / std[1];
      tensor[o + 2 * plane] = (r * scale - mean[2]) / std[2];
    }
  }
}

/** Finds text regions in the detector's probability map. */
export function findRegions(map: Float32Array, width: number, height: number): RotatedRect[] {
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const regions: RotatedRect[] = [];
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start] < DET_THRESHOLD) continue;
    let sum = 0;
    let count = 0;
    // Only the ends of each row can lie on the hull.
    const rows = new Map<number, [number, number]>();
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % width;
      const y = (p - x) / width;
      sum += map[p];
      count++;
      const row = rows.get(y);
      if (!row) rows.set(y, [x, x]);
      else if (x < row[0]) row[0] = x;
      else if (x > row[1]) row[1] = x;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (seen[n] || map[n] < DET_THRESHOLD) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (sum / count < DET_BOX_SCORE) continue;
    const points: Point[] = [];
    for (const [y, [x0, x1]] of rows) {
      points.push({ x: x0, y }, { x: x1 + 1, y }, { x: x0, y: y + 1 }, { x: x1 + 1, y: y + 1 });
    }
    const rect = minAreaRect(points);
    if (Math.min(rect.width, rect.height) < DET_MIN_SIDE) continue;
    const grow = (rect.width * rect.height * UNCLIP_RATIO) / (2 * (rect.width + rect.height));
    regions.push({ ...rect, width: rect.width + 2 * grow, height: rect.height + 2 * grow });
  }
  return regions;
}

/** Greedy CTC decode: drop repeats and blanks, average what is kept. */
export function decode(
  data: Float32Array,
  steps: number,
  classes: number,
): { text: string; confidence: number } {
  let text = '';
  let sum = 0;
  let kept = 0;
  let previous = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    for (let c = 1; c < classes; c++) {
      if (data[t * classes + c] > data[t * classes + best]) best = c;
    }
    if (best !== 0 && best !== previous) {
      text += CHARSET[best] ?? '';
      sum += data[t * classes + best];
      kept++;
    }
    previous = best;
  }
  return { text: text.trim(), confidence: kept ? sum / kept : 0 };
}

export async function readText(
  image: Pixels,
  det: RunModel,
  rec: RunModel,
  { maxSide, maxLines }: ReadOptions,
): Promise<TextLine[]> {
  const shrink = Math.min(1, maxSide / Math.max(image.width, image.height));
  // The detector needs sides that are multiples of 32.
  const dw = Math.max(32, Math.round((image.width * shrink) / 32) * 32);
  const dh = Math.max(32, Math.round((image.height * shrink) / 32) * 32);
  const whole: RotatedRect = {
    cx: image.width / 2,
    cy: image.height / 2,
    width: image.width,
    height: image.height,
    angle: 0,
  };
  const input = new Float32Array(3 * dw * dh);
  sample(image, whole, dw, dh, input, dw, DET_MEAN, DET_STD);
  const map = await det(input, [1, 3, dh, dw]);

  const sx = image.width / dw;
  const sy = image.height / dh;
  const regions = findRegions(map.data, dw, dh)
    .map((r) => ({ ...r, cx: r.cx * sx, cy: r.cy * sy, width: r.width * sx, height: r.height * sy }))
    // Text that reads upright is wider than tall; skip poles, edges and panel gaps.
    .filter((r) => r.width > r.height * 0.8)
    .sort((a, b) => b.height - a.height)
    .slice(0, maxLines);

  const lines: TextLine[] = [];
  for (const region of regions) {
    const w = Math.min(
      REC_MAX_WIDTH,
      Math.max(16, Math.round((region.width / region.height) * REC_HEIGHT)),
    );
    const padded = Math.max(REC_MIN_WIDTH, Math.ceil(w / 32) * 32);
    const crop = new Float32Array(3 * REC_HEIGHT * padded);
    sample(image, region, w, REC_HEIGHT, crop, padded, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    const out = await rec(crop, [1, 3, REC_HEIGHT, padded]);
    const { text, confidence } = decode(out.data, out.dims[1], out.dims[2]);
    if (text) lines.push({ text, confidence, box: corners(region) });
  }
  return lines;
}
