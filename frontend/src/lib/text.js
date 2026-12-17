// Display helpers for document text. None of these change stored content; they only
// decide how the original characters are laid out and highlighted on screen.

/**
 * Join the visual line breaks a PDF puts inside a paragraph so text reflows to the
 * reader's width. Every character is kept: a line ending in a hyphen followed by a
 * lowercase word is joined without a space (the hyphen stays), all other breaks become
 * a single space.
 */
export function reflow(text) {
  const lines = text.split("\n");
  let out = lines[0] ?? "";
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].replace(/^\s+/, "");
    if (!line) continue;
    out += /\p{L}-$/u.test(out) && /^\p{Ll}/u.test(line) ? line : ` ${line}`;
  }
  return out;
}

export function displayText(block, preserveLineBreaks) {
  // Line breaks and indentation are part of code, so it is never reflowed.
  return preserveLineBreaks || block.role === "code" ? block.text : reflow(block.text);
}

export const MIN_QUERY_LENGTH = 2;

/**
 * Find every case-insensitive occurrence of `query` in the displayed text.
 * Returns matches in reading order: { id, page, block, start, end }.
 */
export function findMatches(pages, query, preserveLineBreaks = false) {
  const needle = query.trim().toLowerCase();
  if (needle.length < MIN_QUERY_LENGTH) return [];
  const matches = [];
  for (const page of pages) {
    for (const block of page.blocks) {
      const hay = displayText(block, preserveLineBreaks).toLowerCase();
      let from = 0;
      let at;
      while ((at = hay.indexOf(needle, from)) !== -1) {
        matches.push({
          id: matches.length,
          page: page.number,
          block: block.index,
          start: at,
          end: at + needle.length,
        });
        from = at + needle.length;
      }
    }
  }
  return matches;
}

/** Split text into plain and highlighted segments for the given (sorted) matches. */
export function splitByMatches(text, matches) {
  const segments = [];
  let pos = 0;
  for (const m of matches) {
    if (m.start > pos) segments.push({ text: text.slice(pos, m.start), matchId: null });
    segments.push({ text: text.slice(m.start, m.end), matchId: m.id });
    pos = m.end;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), matchId: null });
  return segments;
}

/**
 * Split text for Listen Mode highlighting. `range` has the sentence being read
 * (sentenceStart/sentenceEnd) and optionally the word (wordStart/wordEnd), all as
 * offsets into `text`. Returns parts [{ text, kind: "plain" | "sentence" | "word" }]
 * that always rejoin to exactly `text`.
 */
export function splitForSpeech(text, range) {
  const clamp = (n) => Math.min(text.length, Math.max(0, n));
  const s0 = clamp(range.sentenceStart);
  const s1 = clamp(Math.max(range.sentenceEnd, s0));
  const hasWord = range.wordStart != null && range.wordEnd != null && range.wordEnd > range.wordStart;
  const w0 = hasWord ? clamp(Math.max(range.wordStart, s0)) : s1;
  const w1 = hasWord ? clamp(Math.min(range.wordEnd, s1)) : s1;

  const parts = [
    { text: text.slice(0, s0), kind: "plain" },
    { text: text.slice(s0, w0), kind: "sentence" },
    { text: text.slice(w0, w1), kind: "word" },
    { text: text.slice(w1, s1), kind: "sentence" },
    { text: text.slice(s1), kind: "plain" },
  ];
  return parts.filter((p) => p.text);
}

/**
 * Table of contents: the PDF's own outline when it has one, otherwise the headings
 * detected during extraction. Entries: { key, level, title, page }.
 */
export function buildContents(content) {
  if (content.outline?.length) {
    return {
      source: "outline",
      entries: content.outline.map((e, i) => ({ key: `o${i}`, ...e })),
    };
  }
  const entries = [];
  for (const page of content.pages) {
    for (const block of page.blocks) {
      if (block.role === "heading") {
        entries.push({ key: `h${page.number}-${block.index}`, level: 1, title: reflow(block.text), page: page.number });
      }
    }
  }
  return { source: "headings", entries };
}

export function readingMinutes(wordCount, wordsPerMinute = 230) {
  return Math.max(1, Math.round(wordCount / wordsPerMinute));
}
