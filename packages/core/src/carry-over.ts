import { FieldType, type ExpectedField, type ReviewAction } from '@lomi/shared';
import { isWholeLines, normalizeWhitespace, quoteAppears } from './evidence.js';
import type { ValueRow } from './rows.js';

const DATE_PART_DIGITS = 2;

type Review = { action: ReviewAction; correctedValue: string | null; note: string | null };

/** A field of the previous extracted version, with its latest review if it has one. */
export type PreviousValue = {
  id: string;
  field: string;
  value: string | null;
  evidence: string | null;
  review?: Review & { id: number };
};

export type PlannedValue = ValueRow & {
  previousValueId: string | null;
  carried: (Review & { carriedFromReviewId: number }) | null;
};

const isoDate = (text: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return undefined;
  const two = (part: number) => String(part).padStart(DATE_PART_DIGITS, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};

/** The form two readings are compared in. Falls back to the plain text if it does not parse. */
export function normalizeValue(type: ExpectedField['type'], value: string): string {
  const text = normalizeWhitespace(value).toLowerCase();
  if (type === FieldType.Text) return text;
  if (type === FieldType.Date) return isoDate(normalizeWhitespace(value)) ?? text;
  const digits = text.replace(/usd|[$%,\s]/g, '');
  return digits && Number.isFinite(Number(digits)) ? String(Number(digits)) : text;
}

/**
 * A review is carried when the new reading equals what was extracted before (never the correction)
 * AND the quote that was reviewed is still in the new text. Comparing the old quote with the new
 * text, not with the new quote, keeps this independent of how the model quotes each time.
 * A quote that was whole lines must still be whole lines: words added to a line change what it says.
 */
export function planCarryOver(
  fields: readonly ExpectedField[],
  rows: ValueRow[],
  previous: PreviousValue[],
  parsedText: string,
  previousText: string,
): PlannedValue[] {
  return rows.map((row) => {
    const before = previous.find((candidate) => candidate.field === row.field);
    const type = fields.find((candidate) => candidate.field === row.field)?.type ?? FieldType.Text;
    const fresh = { ...row, previousValueId: before?.id ?? null, carried: null };

    if (!before?.review || row.value === null || before.value === null || before.evidence === null) return fresh;
    if (normalizeValue(type, row.value) !== normalizeValue(type, before.value)) return fresh;
    const stillThere = isWholeLines(previousText, before.evidence) ? isWholeLines : quoteAppears;
    if (!stillThere(parsedText, before.evidence)) return fresh;

    const { id, action, correctedValue, note } = before.review;
    return {
      ...fresh,
      // Keep the quote the reviewer saw; it is verbatim in this version too.
      evidence: before.evidence,
      carried: { action, correctedValue, note, carriedFromReviewId: id },
    };
  });
}
