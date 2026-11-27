export const normalizeWhitespace = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The hallucination defence: the quote must be in the text verbatim, give or take whitespace. */
export function quoteAppears(text: string, quote: string) {
  const needle = normalizeWhitespace(quote);
  return needle !== '' && normalizeWhitespace(text).includes(needle);
}
