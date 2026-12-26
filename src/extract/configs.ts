import type { ExtractConfig } from './types';

/**
 * Everything the tool can extract. The first entry is the default. To extract
 * something new, add an entry here; the rest of the app reads these settings.
 */
export const extractConfigs: ExtractConfig[] = [
  {
    kind: 'text',
    id: 'text',
    label: 'All text',
  },
  {
    kind: 'numbers',
    id: 'green_line_consist',
    label: 'MBTA Green Line consist',
    hint: 'Point at the car number',
    digits: 4,
    ranges: [
      { label: 'Type 7', from: 3600, to: 3719 },
      { label: 'Type 8', from: 3800, to: 3894 },
      { label: 'Type 9', from: 3900, to: 3923 },
      { label: 'Type 10', from: 4001, to: 4102 },
    ],
    slots: [
      { key: 'lead', label: 'Lead car' },
      { key: 'trailing', label: 'Trailing car', optional: true },
    ],
    outputKeys: { number: 'car', range: 'model' },
  },
];
