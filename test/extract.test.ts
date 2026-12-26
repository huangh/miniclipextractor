import { describe, expect, it } from 'vitest';
import { newCapture, toOutputString } from '../src/capture';
import { anyNumber } from '../src/extract/anyNumber';
import { greenLineConsist } from '../src/extract/greenLine';
import { Tracker } from '../src/extract/tracker';

const read = (text: string) => greenLineConsist.parse(text, 1)?.value ?? null;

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
    expect(greenLineConsist.parse('38S0', 1)!.confidence).toBeLessThan(1);
  });
});

it('reads any number of 2 to 8 digits', () => {
  expect(anyNumber.parse('Bus 0712', 1)?.value).toBe('0712');
  expect(anyNumber.parse('123456789', 1)).toBeNull();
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
  const evidence = null;

  it('names the lead and trailing cars', () => {
    const capture = newCapture(greenLineConsist);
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
    const capture = newCapture(greenLineConsist);
    capture.slots.lead = { value: '4002', edited: false, evidence };
    capture.slots.trailing = { value: '', edited: true, evidence };
    expect(JSON.parse(toOutputString(capture)).trailing).toBeNull();
  });
});
