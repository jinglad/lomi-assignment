import { expect, it } from 'vitest';
import { toValueRows } from './rows.js';

const expected = [{ field: 'invoice_number' }, { field: 'total_amount' }];
const text = 'Invoice Number: INV-1\nTotal Due: $10.00';
const found = { value: '10.00', evidence: 'Total Due: $10.00' };
const gap = (field: string, gapReason: string) => ({ field, value: null, evidence: null, gapReason });

it('writes exactly one row per expected field, ignoring anything extra', () => {
  const rows = toValueRows(expected, { total_amount: found, made_up_field: found }, text);
  expect(rows).toEqual([
    gap('invoice_number', 'not found in the document'),
    { field: 'total_amount', value: '10.00', evidence: 'Total Due: $10.00', gapReason: null },
  ]);
});

it('keeps the reason the model gave for a gap', () => {
  const [row] = toValueRows(expected, { invoice_number: { value: null, evidence: null, reason: 'illegible' } }, text);
  expect(row.gapReason).toBe('illegible');
});

it('never keeps a value that has no quote', () => {
  const [row] = toValueRows(expected, { invoice_number: { value: 'INV-1', evidence: '  ' } }, text);
  expect(row).toEqual(gap('invoice_number', 'no evidence quoted'));
});

it('turns a hallucinated quote into a gap, dropping both the value and the quote', () => {
  const invented = { value: '9999.00', evidence: 'Total Due: $9,999.00' };
  const [, row] = toValueRows(expected, { total_amount: invented }, text);
  expect(row).toEqual(gap('total_amount', 'the quoted evidence does not appear in this version of the document'));
});
