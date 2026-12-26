import type { NumbersConfig, Reading } from './types';

// Letters the reader commonly returns in place of a digit.
const LOOKALIKES: Record<string, string> = {
  O: '0', D: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8',
};

/** The label of the range a number falls in, or null when it is in none. */
export function rangeLabel(config: NumbersConfig, value: string): string | null {
  if (!/^\d+$/.test(value) || value.length !== config.digits) return null;
  const n = Number(value);
  return config.ranges.find((range) => n >= range.from && n <= range.to)?.label ?? null;
}

/** Finds an accepted number in one line of recognized text. */
export function parseNumber(config: NumbersConfig, text: string, confidence: number): Reading | null {
  const upper = text.toUpperCase();
  // The joined form covers widely spaced digits, such as "38 50".
  for (const token of [...upper.split(/[^A-Z0-9]+/), upper.replace(/\s+/g, '')]) {
    if (token.length !== config.digits) continue;
    // One lookalike letter is a plausible misread; more is probably a word.
    if ((token.match(/\d/g)?.length ?? 0) < config.digits - 1) continue;
    const value = token.replace(/\D/g, (c) => LOOKALIKES[c] ?? c);
    if (!rangeLabel(config, value)) continue;
    return { value, confidence: value === token ? confidence : confidence * 0.9 };
  }
  return null;
}
