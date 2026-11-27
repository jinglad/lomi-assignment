import { expect, it } from 'vitest';
import { toValueRows } from './rows.js';

const expected = [{ field: 'invoice_number' }, { field: 'total_amount' }];
const found = { value: '10.00', evidence: 'Total Due: $10.00' };

it('writes exactly one row per expected field, ignoring anything extra', () => {
  const rows = toValueRows(expected, { total_amount: found, made_up_field: found });
  expect(rows).toEqual([
    { field: 'invoice_number', value: null, evidence: null, gapReason: 'not found in the document' },
    { field: 'total_amount', value: '10.00', evidence: 'Total Due: $10.00', gapReason: null },
  ]);
});

it('keeps the reason the extractor gave for a gap', () => {
  const [row] = toValueRows(expected, { invoice_number: { value: null, evidence: null, reason: 'illegible' } });
  expect(row.gapReason).toBe('illegible');
});

it('never keeps a value that has no quote', () => {
  const [row] = toValueRows(expected, { invoice_number: { value: 'INV-1', evidence: '  ' } });
  expect(row).toEqual({ field: 'invoice_number', value: null, evidence: null, gapReason: 'no evidence quoted' });
});
