export interface Reading {
  value: string;
  confidence: number;
}

/** Reads every section of text in view, from top to bottom. */
export interface TextConfig {
  kind: 'text';
  id: string;
  label: string;
}

/** Reads one number per slot, in order, and locks each once it is certain. */
export interface NumbersConfig {
  kind: 'numbers';
  id: string;
  label: string;
  hint: string;
  digits: number;
  /** Only numbers inside one of these ranges are accepted. */
  ranges: { label: string; from: number; to: number }[];
  /** Filled in order, one distinct number each. */
  slots: {
    key: string;
    label: string;
    /** Whether a capture can finish without this slot. */
    optional?: boolean;
  }[];
  /** What the output calls a number and the label of its range. */
  outputKeys: { number: string; range: string };
}

export type ExtractConfig = TextConfig | NumbersConfig;
