// Word ranges inside a piece of text. A "word" is any run of non-whitespace, which
// matches how speech engines report boundaries (punctuation stays attached).

/** All word ranges [{start, end}] in text. */
export function wordRanges(text) {
  return [...text.matchAll(/\S+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/**
 * The word at or after `index`: if index points at whitespace, the next word.
 * `length` (from a boundary event) is trusted when it is positive.
 * Returns {start, end} or null when there is no word left.
 */
export function wordAt(text, index, length = 0) {
  let start = Math.max(0, index);
  while (start < text.length && /\s/.test(text[start])) start += 1;
  if (start >= text.length) return null;
  if (length > 0 && start === index) return { start, end: Math.min(text.length, start + length) };
  let end = start;
  while (end < text.length && !/\s/.test(text[end])) end += 1;
  return { start, end };
}

/** Move an offset back to the start of the word containing it. */
export function wordStartBefore(text, offset) {
  let i = Math.min(Math.max(0, offset), text.length);
  while (i > 0 && !/\s/.test(text[i - 1])) i -= 1;
  return i;
}
