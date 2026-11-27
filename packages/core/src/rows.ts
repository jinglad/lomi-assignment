import { quoteAppears } from './evidence.js';

export type FoundValue = { value: string | null; evidence: string | null; reason?: string };

export type ValueRow = {
  field: string;
  value: string | null;
  evidence: string | null;
  gapReason: string | null;
};

/**
 * One row per *expected* field, whatever the model returned: no duplicates, no silent omissions.
 * A value survives only with a quote that is really in this version's text; otherwise it is a gap,
 * and neither the value nor the quote is kept (the raw reply still has them for debugging).
 */
export function toValueRows(
  expected: readonly { field: string }[],
  found: Partial<Record<string, FoundValue>>,
  parsedText: string,
): ValueRow[] {
  return expected.map(({ field }) => {
    const { value, evidence, reason } = found[field] ?? { value: null, evidence: null, reason: undefined };
    const gap = (gapReason: string) => ({ field, value: null, evidence: null, gapReason });

    if (!value?.trim()) return gap(reason?.trim() || 'not found in the document');
    if (!evidence?.trim()) return gap('no evidence quoted');
    if (!quoteAppears(parsedText, evidence)) {
      return gap('the quoted evidence does not appear in this version of the document');
    }
    return { field, value, evidence, gapReason: null };
  });
}
