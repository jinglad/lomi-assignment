import type { ExpectedField } from '@lomi/shared';
import { describe, expect, it } from 'vitest';
import { normalizeValue, planCarryOver, type PreviousValue } from './carry-over.js';

const fields: ExpectedField[] = [{ field: 'total', type: 'money' }];
const text = 'Total Due: $10.00\nThank you';
const row = (value: string | null, evidence: string | null = 'Total Due: $10.00') => ({
  field: 'total',
  value,
  evidence: value === null ? null : evidence,
  gapReason: value === null ? 'not found' : null,
});
const review = { id: 7, action: 'approved' as const, correctedValue: null, note: 'checked' };
const before: PreviousValue = { id: 'v1', field: 'total', value: '10.00', evidence: 'Total Due: $10.00', review };
const plan = (current: ReturnType<typeof row>, previous: PreviousValue = before, newText = text, oldText = text) =>
  planCarryOver(fields, [current], [previous], newText, oldText)[0];

describe('normalizeValue', () => {
  it.each([
    ['money', '$5,230.29', '5230.29'],
    ['money', '2350', '$2,350.00'],
    ['percent', '4.2%', '4.2'],
    ['number', '24', '24.0'],
    ['date', 'March 1, 2025', '2025-03-01'],
    ['string', 'MERIDIAN  Office\nSupplies LLC', 'meridian office supplies llc'],
  ] as const)('treats %s %s and %s as the same', (type, a, b) => {
    expect(normalizeValue(type, a)).toBe(normalizeValue(type, b));
  });

  it.each([
    ['money', '5230.29', '6126.45'],
    ['date', '2025-10-14', '2025-11-13'],
    ['string', 'Dana Okafor', 'Dana Okafor Jr'],
    ['number', '24', 'twenty-four'],
  ] as const)('keeps different %s values apart', (type, a, b) => {
    expect(normalizeValue(type, a)).not.toBe(normalizeValue(type, b));
  });
});

describe('planCarryOver', () => {
  it('carries the review when the value is the same and the old quote is still there', () => {
    // The model quoted and formatted it differently this time.
    expect(plan(row('$10', 'Total Due:'))).toEqual({
      field: 'total',
      value: '$10',
      evidence: 'Total Due: $10.00',
      gapReason: null,
      previousValueId: 'v1',
      carried: { action: 'approved', correctedValue: null, note: 'checked', carriedFromReviewId: 7 },
    });
  });

  it('does not carry a changed value, even if the old quote survives somewhere', () => {
    expect(plan(row('12.00'))).toMatchObject({ carried: null, previousValueId: 'v1' });
  });

  it('does not carry when the old quote is gone, even if the value reads the same', () => {
    expect(plan(row('10.00', 'Balance: 10.00'), before, 'Balance: 10.00').carried).toBeNull();
  });

  it.each(['Total Due: $10.00 CAD', 'Estimated Total Due: $10.00', 'Total Due: $10.00 (disputed, do not pay)'])(
    'does not carry a quoted line that now reads "%s"',
    (line) => {
      expect(plan(row('10.00', line), before, `${line}\nThank you`).carried).toBeNull();
    },
  );

  it('carries a quoted line that is now wrapped over two lines', () => {
    expect(plan(row('10.00'), before, 'Thank you\nTotal Due:\n$10.00').carried).not.toBeNull();
  });

  it('carries a quote from inside a line wherever the line breaks move it', () => {
    const inside = { ...before, evidence: 'the total is $10.00' };
    const oldText = 'Please note that the total is $10.00 and is due now.';
    const newText = 'Please note that\nthe total is $10.00 and is\ndue now.';

    expect(plan(row('10.00'), inside, newText, oldText).carried).not.toBeNull();
  });

  it('compares with what was extracted before, never with the correction', () => {
    const corrected = { ...before, review: { ...review, action: 'corrected' as const, correctedValue: '11.00' } };

    expect(plan(row('10.00'), corrected).carried).toMatchObject({ correctedValue: '11.00' });
    expect(plan(row('11.00'), corrected).carried).toBeNull();
  });

  it('leaves an unreviewed value pending, but still links it', () => {
    expect(plan(row('10.00'), { ...before, review: undefined })).toMatchObject({ carried: null, previousValueId: 'v1' });
  });

  it('never carries a gap, on either side', () => {
    expect(plan(row(null)).carried).toBeNull();
    expect(plan(row('10.00'), { ...before, value: null, evidence: null }).carried).toBeNull();
  });

  it('has nothing to link on a first version', () => {
    expect(planCarryOver(fields, [row('10.00')], [], text, '')[0]).toMatchObject({ previousValueId: null, carried: null });
  });
});
