export const normalizeWhitespace = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The hallucination defence: the quote must be in the text verbatim, give or take whitespace. */
export function quoteAppears(text: string, quote: string) {
  const needle = normalizeWhitespace(quote);
  return needle !== '' && normalizeWhitespace(text).includes(needle);
}

/** Whether the quote is one or more complete lines of the text, not words from inside a line. */
export function isWholeLines(text: string, quote: string) {
  const needle = normalizeWhitespace(quote);
  const lines = text.split('\n').map(normalizeWhitespace).filter(Boolean);
  return lines.some((line, from) => {
    let run = line;
    for (let next = from + 1; run.length < needle.length && next < lines.length; next++) run += ` ${lines[next]}`;
    return run === needle;
  });
}
