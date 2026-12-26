import type { TextLine } from '../ocr/types';

const MIN_CONFIDENCE = 0.6;

interface Block {
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Height of the text itself, unaffected by tilt or by how many lines there are. */
  size: number;
}

/** How far the text as a whole is tilted, in radians. */
function commonTilt(lines: TextLine[]): number {
  const tilts = lines
    .map(({ box: [start, end] }) => Math.atan2(end.y - start.y, end.x - start.x))
    .sort((a, b) => a - b);
  return tilts[Math.floor(tilts.length / 2)] ?? 0;
}

/** Straightens by `tilt`, so that words on one row share a height. */
function toBlock({ text, box }: TextLine, tilt: number): Block {
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const xs = box.map((p) => p.x * cos + p.y * sin);
  const ys = box.map((p) => p.y * cos - p.x * sin);
  return {
    text,
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
    size: Math.hypot(box[3].x - box[0].x, box[3].y - box[0].y),
  };
}

const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.min(a1, b1) - Math.max(a0, b0);

const similarSize = (a: Block, b: Block) =>
  Math.max(a.size, b.size) < 1.6 * Math.min(a.size, b.size);

const merge = (a: Block, b: Block): Block => ({
  text: `${a.text} ${b.text}`,
  left: Math.min(a.left, b.left),
  right: Math.max(a.right, b.right),
  top: Math.min(a.top, b.top),
  bottom: Math.max(a.bottom, b.bottom),
  size: (a.size + b.size) / 2,
});

const sameRow = (a: Block, b: Block) =>
  similarSize(a, b) && overlap(a.top, a.bottom, b.top, b.bottom) > Math.min(a.size, b.size) * 0.5;

/** Same row, and close enough to be the next word. */
const continuesRow = (row: Block, next: Block) =>
  sameRow(row, next) && next.left - row.right < Math.min(row.size, next.size);

/** Directly below, and close enough to be the next line of a paragraph. */
function continuesSection(line: Block, next: Block): boolean {
  const size = Math.min(line.size, next.size);
  return (
    similarSize(line, next) &&
    next.top > line.top &&
    next.top - line.bottom < size * 0.5 &&
    overlap(line.left, line.right, next.left, next.right) > 0
  );
}

/**
 * Groups lines of text into sections: neighbouring lines of similar size read
 * as one. Sections are ordered from top to bottom, then left to right.
 */
export function toSections(lines: TextLine[]): string[] {
  const legible = lines.filter(
    (line) => line.confidence >= MIN_CONFIDENCE && /[\p{L}\p{N}]/u.test(line.text),
  );
  const tilt = commonTilt(legible);
  const words = legible
    .map((line) => toBlock(line, tilt))
    .sort((a, b) => a.left - b.left);

  const rows: Block[] = [];
  for (const word of words) {
    const index = rows.findIndex((row) => continuesRow(row, word));
    if (index < 0) rows.push(word);
    else rows[index] = merge(rows[index], word);
  }
  rows.sort((a, b) => a.top - b.top);
  // Columns on one row are never perfectly level, so read those left to right.
  for (let i = 1; i < rows.length; i++) {
    for (let j = i; j > 0 && sameRow(rows[j - 1], rows[j]) && rows[j].left < rows[j - 1].left; j--) {
      [rows[j - 1], rows[j]] = [rows[j], rows[j - 1]];
    }
  }

  // Compare with a section's last line, since the whole section may be wider.
  const sections: { whole: Block; last: Block }[] = [];
  for (const row of rows) {
    const section = sections.find(({ last }) => continuesSection(last, row));
    if (section) {
      section.whole = merge(section.whole, row);
      section.last = row;
    } else {
      sections.push({ whole: row, last: row });
    }
  }
  return sections.map(({ whole }) => whole.text);
}
