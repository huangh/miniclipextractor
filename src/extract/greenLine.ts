import type { ExtractType, SlotValue } from './types';

/** MBTA Green Line car numbers. Change this table when the fleet changes. */
export const GREEN_LINE_FLEET = [
  { model: 'Type 7', from: 3600, to: 3719 },
  { model: 'Type 8', from: 3800, to: 3894 },
  { model: 'Type 9', from: 3900, to: 3923 },
  { model: 'Type 10', from: 4001, to: 4102 },
];

export function carModel(value: string): string | null {
  if (!/^\d{4}$/.test(value)) return null;
  const n = Number(value);
  return GREEN_LINE_FLEET.find((f) => n >= f.from && n <= f.to)?.model ?? null;
}

// Letters the reader commonly returns in place of a digit.
const LOOKALIKES: Record<string, string> = {
  O: '0', D: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8',
};

function toCarNumber(token: string): { value: string; corrected: boolean } | null {
  if (token.length !== 4) return null;
  if ((token.match(/\d/g)?.length ?? 0) < 3) return null;
  const value = token.replace(/\D/g, (c) => LOOKALIKES[c] ?? c);
  return carModel(value) ? { value, corrected: value !== token } : null;
}

export const greenLineConsist: ExtractType = {
  id: 'green_line_consist',
  label: 'Green Line consist',
  hint: 'Point at the car number',
  slots: [
    { key: 'lead', label: 'Lead car' },
    { key: 'trailing', label: 'Trailing car', optional: true },
  ],
  parse(text, confidence) {
    const upper = text.toUpperCase();
    // The joined form covers widely spaced digits, such as "38 50".
    const tokens = [...upper.split(/[^A-Z0-9]+/), upper.replace(/\s+/g, '')];
    for (const token of tokens) {
      const found = toCarNumber(token);
      if (found) {
        return { value: found.value, confidence: found.corrected ? confidence * 0.9 : confidence };
      }
    }
    return null;
  },
  describe: carModel,
  output(values) {
    const car = (slot: SlotValue | null) =>
      slot && {
        car: slot.value,
        model: carModel(slot.value),
        ...(slot.edited ? { edited: true } : {}),
      };
    return { lead: car(values.lead), trailing: car(values.trailing) };
  },
};
