export type FoundValue = { value: string | null; evidence: string | null; reason?: string };

export type ValueRow = {
  field: string;
  value: string | null;
  evidence: string | null;
  gapReason: string | null;
};

/**
 * One row per *expected* field, whatever the extractor returned: no duplicates, no silent omissions.
 * Phase 3 adds the check that the quote appears in the parsed text.
 */
export function toValueRows(
  expected: readonly { field: string }[],
  found: Partial<Record<string, FoundValue>>,
): ValueRow[] {
  return expected.map(({ field }) => {
    const item = found[field];
    if (item?.value?.trim() && item.evidence?.trim()) {
      return { field, value: item.value, evidence: item.evidence, gapReason: null };
    }
    const reason = item?.reason?.trim() || (item?.value ? 'no evidence quoted' : 'not found in the document');
    return { field, value: null, evidence: null, gapReason: reason };
  });
}
