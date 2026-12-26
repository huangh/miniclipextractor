import type { ExtractType } from './types';

/** Fallback for anything without its own rules: a single number of 2 to 8 digits. */
export const anyNumber: ExtractType = {
  id: 'number',
  label: 'Any number',
  hint: 'Point at a number',
  slots: [{ key: 'number', label: 'Number' }],
  parse(text, confidence) {
    const match = text.match(/(?<!\d)\d{2,8}(?!\d)/);
    return match ? { value: match[0], confidence } : null;
  },
  describe: (value) => (/^\d+$/.test(value) ? `${value.length} digits` : null),
  output: ({ number }) => ({
    number: number?.value ?? null,
    ...(number?.edited ? { edited: true } : {}),
  }),
};
