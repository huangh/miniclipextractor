import type { ExtractType, SlotValue } from './extract/types';

export interface Evidence {
  /** The full camera frame, as a JPEG. */
  image: Blob;
  takenAt: Date;
}

export interface FilledSlot extends SlotValue {
  evidence: Evidence | null;
}

/**
 * Everything one capture produced. Held in memory only for now; this is the
 * object to save once captures are stored along with their screenshots.
 */
export interface Capture {
  type: ExtractType;
  capturedAt: Date;
  slots: Record<string, FilledSlot | null>;
}

export function newCapture(type: ExtractType): Capture {
  return {
    type,
    capturedAt: new Date(),
    slots: Object.fromEntries(type.slots.map((slot) => [slot.key, null])),
  };
}

/** ISO 8601 in local time with its UTC offset, to the second. */
export function localTimestamp(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 19);
  const pad = (n: number) => String(n).padStart(2, '0');
  const size = Math.abs(offset);
  return `${local}${offset < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
}

/** The string to copy: one line of JSON. */
export function toOutputString(capture: Capture): string {
  const values = Object.fromEntries(
    Object.entries(capture.slots).map(([key, slot]) => [key, slot?.value ? slot : null]),
  );
  return JSON.stringify({
    type: capture.type.id,
    ...capture.type.output(values),
    capturedAt: localTimestamp(capture.capturedAt),
  });
}
