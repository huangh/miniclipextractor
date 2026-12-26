import type { Reading } from './types';

const WINDOW = 12;
const HITS = 3;
const MIN_CONFIDENCE = 0.8;
// A value one digit away from a filled one is more likely a misread of it.
const HITS_IF_SIMILAR = 6;

function oneDigitApart(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let different = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) different++;
  return different === 1;
}

/**
 * Decides when a number has been read often enough to trust. A single frame
 * can misread a digit, so a value must repeat across recent frames and clearly
 * outnumber any value that differs from it by one digit.
 */
export class Tracker {
  private frames: Reading[][] = [];

  /** Adds one frame's readings; returns values to accept, best supported first. */
  observe(readings: Reading[], taken: string[]): string[] {
    this.frames.push(readings);
    if (this.frames.length > WINDOW) this.frames.shift();

    return this.values()
      .filter((value) => !taken.includes(value) && this.isSettled(value, taken))
      .sort((a, b) => this.hits(b) - this.hits(a));
  }

  /** Values seen in the recent frames. */
  values(): string[] {
    return [...new Set(this.frames.flat().map((r) => r.value))];
  }

  reset(): void {
    this.frames = [];
  }

  private hits(value: string): number {
    return this.frames.filter((frame) => frame.some((r) => r.value === value)).length;
  }

  private isSettled(value: string, taken: string[]): boolean {
    const confidences = this.frames.flat().filter((r) => r.value === value).map((r) => r.confidence);
    const mean = confidences.reduce((a, b) => a + b, 0) / confidences.length;
    if (mean < MIN_CONFIDENCE) return false;

    const hits = this.hits(value);
    let needed = HITS;
    for (const rival of new Set([...this.values(), ...taken])) {
      if (!oneDigitApart(value, rival) || this.seenTogether(value, rival)) continue;
      if (taken.includes(rival)) needed = HITS_IF_SIMILAR;
      if (this.hits(rival) * 2 >= hits) return false;
    }
    return hits >= needed;
  }

  /**
   * Two numbers that keep sharing a frame are two real numbers, however alike
   * they look. Once isn't enough: a car can show its number in two places, and
   * one of them can be misread.
   */
  private seenTogether(a: string, b: string): boolean {
    const shared = this.frames.filter(
      (frame) => frame.some((r) => r.value === a) && frame.some((r) => r.value === b),
    );
    return shared.length >= HITS;
  }
}
