export interface Reading {
  value: string;
  confidence: number;
}

export interface Slot {
  key: string;
  label: string;
  /** Whether a capture can finish without this slot. */
  optional?: boolean;
}

export interface SlotValue {
  value: string;
  /** True when a person typed or corrected the value. */
  edited: boolean;
}

/**
 * One kind of thing the camera can extract. To support another line or label,
 * add an ExtractType and list it in `extractTypes`; nothing else needs to change.
 */
export interface ExtractType {
  id: string;
  label: string;
  hint: string;
  /** Filled in order, one distinct value each. */
  slots: Slot[];
  /** Finds a value of this type in one line of recognized text. */
  parse(text: string, confidence: number): Reading | null;
  /** Short note about a value, such as the car model. Null when it isn't recognized. */
  describe(value: string): string | null;
  /** Builds the object that is copied out. Slots with no value are null. */
  output(values: Record<string, SlotValue | null>): Record<string, unknown>;
}
