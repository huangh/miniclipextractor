import { describe, expect, it } from 'vitest';
import { newCapture, toOutputString } from '../src/capture';
import { extractConfigs } from '../src/extract/configs';
import { parseNumber } from '../src/extract/numbers';
import { toSections } from '../src/extract/sections';
import { Tracker } from '../src/extract/tracker';
import type { NumbersConfig } from '../src/extract/types';
import type { TextLine } from '../src/ocr/types';

const greenLine = extractConfigs.find((c) => c.id === 'green_line_consist') as NumbersConfig;
const read = (text: string) => parseNumber(greenLine, text, 1)?.value ?? null;

describe('Green Line car numbers', () => {
  it.each([
    ['3850', '3850'],
    ['MBTA 3672', '3672'],
    ['3 9 0 4', '3904'],
    ['38S0', '3850'],
    ['4002', '4002'],
  ])('reads %s', (text, value) => expect(read(text)).toBe(value));

  it.each(['3750', '4000', '617-222-3200', '38501', 'BOIL', 'SOLO', 'Heath St'])(
    'ignores %s',
    (text) => expect(read(text)).toBeNull(),
  );

  it('trusts a corrected reading less', () => {
    expect(parseNumber(greenLine, '38S0', 1)!.confidence).toBeLessThan(1);
  });
});

describe('text sections', () => {
  const line = (text: string, x: number, y: number, w: number, h: number, confidence = 0.95): TextLine => ({
    text,
    confidence,
    box: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }],
  });

  it('lists separate sections from top to bottom', () => {
    expect(
      toSections([line('EXIT', 0, 400, 90, 30), line('Platform 2', 0, 0, 200, 40), line('3850', 300, 200, 90, 30)]),
    ).toEqual(['Platform 2', '3850', 'EXIT']);
  });

  it('joins the lines of a paragraph', () => {
    expect(
      toSections([line('second line', 5, 34, 180, 30), line('First line and', 0, 0, 200, 30)]),
    ).toEqual(['First line and second line']);
  });

  it('joins words on a row but keeps columns apart', () => {
    expect(
      toSections([line('GATE', 0, 2, 80, 30), line('B12', 95, 0, 60, 30), line('10:45', 400, 1, 90, 30)]),
    ).toEqual(['GATE B12', '10:45']);
  });

  it('reads a tilted row from left to right', () => {
    const tilted = (text: string, x: number, y: number): TextLine => {
      const at = (u: number, v: number) => ({
        x: u * Math.cos(-0.1) - v * Math.sin(-0.1),
        y: u * Math.sin(-0.1) + v * Math.cos(-0.1),
      });
      return { text, confidence: 0.95, box: [at(x, y), at(x + 90, y), at(x + 90, y + 30), at(x, y + 30)] };
    };
    expect(
      toSections([tilted('$4.25', 500, 88), tilted('Bagel', 0, 90), tilted('$3.50', 500, 0), tilted('Coffee', 0, 2)]),
    ).toEqual(['Coffee', '$3.50', 'Bagel', '$4.25']);
  });

  it('keeps a heading apart from smaller text under it', () => {
    expect(toSections([line('SALE', 0, 0, 300, 90), line('Ends Friday', 0, 95, 150, 25)])).toEqual([
      'SALE',
      'Ends Friday',
    ]);
  });

  it('drops noise', () => {
    expect(toSections([line('--', 0, 0, 40, 20), line('x7', 0, 100, 40, 20, 0.3)])).toEqual([]);
  });
});

describe('Tracker', () => {
  const see = (tracker: Tracker, times: number, values: string[], taken: string[] = [], confidence = 0.95) => {
    let accepted: string[] = [];
    for (let i = 0; i < times; i++) {
      accepted = tracker.observe(values.map((value) => ({ value, confidence })), taken);
    }
    return accepted;
  };

  it('accepts a number on its third reading', () => {
    const tracker = new Tracker();
    expect(see(tracker, 2, ['3850'])).toEqual([]);
    expect(see(tracker, 1, ['3850'])).toEqual(['3850']);
  });

  it('ignores unsure readings', () => {
    expect(see(new Tracker(), 10, ['3850'], [], 0.6)).toEqual([]);
  });

  it('waits while two similar readings compete', () => {
    const tracker = new Tracker();
    see(tracker, 2, ['3860']);
    expect(see(tracker, 3, ['3850'])).toEqual([]);
    expect(see(tracker, 2, ['3850'])).toEqual(['3850']);
  });

  it('does not take a misread of the lead car as the trailing car', () => {
    const tracker = new Tracker();
    see(tracker, 8, ['3850']);
    expect(see(tracker, 3, ['3860'], ['3850'])).toEqual([]);
  });

  it('accepts a similar trailing car once it is clearly a different car', () => {
    const tracker = new Tracker();
    see(tracker, 3, ['3850']);
    expect(see(tracker, 7, ['3851'], ['3850'])).toEqual(['3851']);
  });

  it('accepts similar cars that are in view together', () => {
    expect(see(new Tracker(), 6, ['3850', '3851'], ['3850'])).toEqual(['3851']);
  });
});

describe('output string', () => {
  it('is a plain JSON list for text', () => {
    const capture = newCapture({ kind: 'text', id: 'text', label: 'All text' });
    capture.sections = ['Platform 2', 'Say "hi"'];
    expect(JSON.parse(toOutputString(capture))).toEqual(['Platform 2', 'Say "hi"']);
  });

  const evidence = null;

  it('names the lead and trailing cars', () => {
    const capture = newCapture(greenLine);
    capture.slots.lead = { value: '3850', edited: false, evidence };
    capture.slots.trailing = { value: '3672', edited: true, evidence };
    expect(JSON.parse(toOutputString(capture))).toEqual({
      type: 'green_line_consist',
      lead: { car: '3850', model: 'Type 8' },
      trailing: { car: '3672', model: 'Type 7', edited: true },
      capturedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/),
    });
  });

  it('uses null for a car with no number', () => {
    const capture = newCapture(greenLine);
    capture.slots.lead = { value: '4002', edited: false, evidence };
    capture.slots.trailing = { value: '', edited: true, evidence };
    expect(JSON.parse(toOutputString(capture)).trailing).toBeNull();
  });
});
