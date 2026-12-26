import { rangeLabel } from './extract/numbers';
import type { ExtractConfig, NumbersConfig, TextConfig } from './extract/types';

export interface Evidence {
  /** The full camera frame, as a JPEG. */
  image: Blob;
  takenAt: Date;
}

export interface FilledSlot {
  value: string;
  /** True when a person typed or corrected the value. */
  edited: boolean;
  evidence: Evidence | null;
}

export interface TextCapture {
  kind: 'text';
  config: TextConfig;
  capturedAt: Date;
  sections: string[];
  evidence: Evidence | null;
}

export interface NumbersCapture {
  kind: 'numbers';
  config: NumbersConfig;
  capturedAt: Date;
  slots: Record<string, FilledSlot | null>;
}

/**
 * Everything one capture produced. Held in memory only for now; this is the
 * object to save once captures are stored along with their screenshots.
 */
export type Capture = TextCapture | NumbersCapture;

export function newCapture(config: TextConfig): TextCapture;
export function newCapture(config: NumbersConfig): NumbersCapture;
export function newCapture(config: ExtractConfig): Capture;
export function newCapture(config: ExtractConfig): Capture {
  const capturedAt = new Date();
  if (config.kind === 'text') {
    return { kind: 'text', config, capturedAt, sections: [], evidence: null };
  }
  const slots = Object.fromEntries(config.slots.map((slot) => [slot.key, null]));
  return { kind: 'numbers', config, capturedAt, slots };
}

/** ISO 8601 in local time with its UTC offset, to the second. */
export function localTimestamp(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 19);
  const pad = (n: number) => String(n).padStart(2, '0');
  const size = Math.abs(offset);
  return `${local}${offset < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}

/** The JSON string to copy. */
export function toOutputString(capture: Capture): string {
  if (capture.kind === 'text') return JSON.stringify(capture.sections, null, 2);

  const { config, slots } = capture;
  const values = config.slots.map(({ key }) => {
    const slot = slots[key];
    if (!slot?.value) return [key, null];
    return [
      key,
      {
        [config.outputKeys.number]: slot.value,
        [config.outputKeys.range]: rangeLabel(config, slot.value),
        ...(slot.edited ? { edited: true } : {}),
      },
    ];
  });
  return JSON.stringify({
    type: config.id,
    ...Object.fromEntries(values),
    capturedAt: localTimestamp(capture.capturedAt),
  });
}
