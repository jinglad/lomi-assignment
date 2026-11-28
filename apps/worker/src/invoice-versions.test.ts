// The brief's re-extraction case on the real fixture PDFs, with a mocked model and no database.
import { readFileSync } from 'node:fs';
import { parseExtractionReply, planCarryOver, toValueRows, type PreviousValue } from '@lomi/core';
import { expectedFieldsSchema } from '@lomi/shared';
import { expect, it } from 'vitest';
import { parsePdf } from './parse.js';
import { answering, INVOICE_V1, INVOICE_V2, type Answers } from './testing.js';

const fixture = (path: string) => readFileSync(new URL(`../../../fixtures/${path}`, import.meta.url));
const fields = expectedFieldsSchema.parse(JSON.parse(fixture('expected-fields.json').toString())).invoice;

const read = (file: string) => parsePdf(new Uint8Array(fixture(`documents/${file}`)));

/** `previous` is only ever version 1 here, so its text is what comes before. */
async function extract(file: string, answers: Answers, previous: PreviousValue[] = []) {
  const text = await read(file);
  const rows = toValueRows(fields, parseExtractionReply(answering(answers), fields), text);
  return planCarryOver(fields, rows, previous, text, await read('invoice-001.pdf'));
}

/** v1 as extracted, with every value approved by a reviewer. */
const reviewedV1 = async () =>
  (await extract('invoice-001.pdf', INVOICE_V1)).map((value, index) => ({
    ...value,
    id: value.field,
    review: { id: index + 1, action: 'approved' as const, correctedValue: null, note: null },
  }));

it('leaves exactly due_date and total_amount to re-review after the revised invoice', async () => {
  const v1 = await reviewedV1();
  expect(v1.every((value) => value.value !== null)).toBe(true);

  const v2 = await extract('invoice-001.v2.pdf', INVOICE_V2, v1);

  expect(v2.filter((value) => !value.carried).map((value) => value.field)).toEqual(['due_date', 'total_amount']);
  expect(v2.filter((value) => value.carried).map((value) => value.field)).toEqual([
    'invoice_number',
    'issue_date',
    'vendor_name',
  ]);
});

it('stores a hallucinated quote as a gap, which is then pending', async () => {
  const invented: Answers = { ...INVOICE_V2, total_amount: ['9999.00', 'Total Due: $9,999.00'] };
  const v2 = await extract('invoice-001.v2.pdf', invented, await reviewedV1());

  expect(v2.find((value) => value.field === 'total_amount')).toMatchObject({
    value: null,
    evidence: null,
    gapReason: 'the quoted evidence does not appear in this version of the document',
    carried: null,
  });
});

it('rejects a quote from the previous version that this version no longer contains', async () => {
  const stale: Answers = { ...INVOICE_V2, due_date: INVOICE_V1.due_date };
  const v2 = await extract('invoice-001.v2.pdf', stale);

  expect(v2.find((value) => value.field === 'due_date')?.value).toBeNull();
});
