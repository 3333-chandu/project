// Turn a document into a playlist of short, speakable segments.
//
// Each segment is an exact slice of a block's displayed (reflowed) text. Nothing is
// added, removed or reworded; segments only decide where one utterance ends and the
// next begins. Short utterances matter because some browsers (notably Chrome with
// online voices) silently stop speaking utterances longer than ~15 seconds.
//
// Segment: { id, page, block, role, start, end, text, words }
//   start/end are character offsets into the block's displayed text, so a speech
//   boundary event at charIndex i maps to block offset start + i (used for highlighting).

import { displayText } from "../text.js";
import { speakableCode } from "./code.js";
import { wordStartBefore } from "./words.js";

export const MAX_SEGMENT_CHARS = 200;

const SENTENCE_FALLBACK = /[^.!?…]*(?:[.!?…]+["'’”)\]]*|$)\s*/gu;

/** Split text into sentence ranges [{start, end}] that exactly tile the text. */
export function sentenceRanges(text) {
  const ranges = [];
  if (typeof Intl !== "undefined" && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
    for (const { index, segment } of segmenter.segment(text)) {
      ranges.push({ start: index, end: index + segment.length });
    }
    return ranges;
  }
  for (const m of text.matchAll(SENTENCE_FALLBACK)) {
    if (m[0].length) ranges.push({ start: m.index, end: m.index + m[0].length });
  }
  return ranges;
}

/** Split one over-long range at the last whitespace (or comma/semicolon) before `max`. */
function splitLong(text, start, end, max) {
  const out = [];
  let s = start;
  while (end - s > max) {
    const window = text.slice(s, s + max);
    let cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    cut = cut > max / 2 ? cut + 2 : window.lastIndexOf(" ") + 1;
    if (cut <= 0) cut = max; // no space at all (e.g. a long URL): hard split
    out.push({ start: s, end: s + cut });
    s += cut;
  }
  out.push({ start: s, end });
  return out;
}

/**
 * Chunk text into ranges no longer than `max` characters, breaking at sentence
 * boundaries where possible. The ranges are contiguous and cover the whole text.
 */
export function chunkText(text, max = MAX_SEGMENT_CHARS) {
  if (!text) return [];
  const pieces = sentenceRanges(text).flatMap((r) =>
    r.end - r.start > max ? splitLong(text, r.start, r.end, max) : [r],
  );
  const chunks = [];
  for (const p of pieces) {
    const last = chunks[chunks.length - 1];
    if (last && p.end - last.start <= max) last.end = p.end;
    else chunks.push({ ...p });
  }
  return chunks;
}

const countWords = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** Code: one segment per line, said in words. Lines with nothing to say ("}") are left out. */
function codeSegments(text) {
  const lines = text.split("\n");
  const count = lines.filter((l) => l.trim()).length;
  const out = [];
  let start = 0;
  for (const line of lines) {
    const spoken = speakableCode(line);
    if (spoken) out.push({ start, end: start + line.length, text: line, spoken, lines: count });
    start += line.length + 1;
  }
  return out;
}

/** Build the ordered playlist for a whole document. */
export function buildPlaylist(pages, max = MAX_SEGMENT_CHARS) {
  const segments = [];
  for (const page of pages) {
    for (const block of page.blocks) {
      const text = displayText(block);
      if (block.role === "code") {
        for (const s of codeSegments(text)) {
          segments.push({
            id: segments.length, page: page.number, block: block.index, role: "code", words: countWords(s.text), ...s,
          });
        }
        continue;
      }
      for (const { start, end } of chunkText(text, max)) {
        const slice = text.slice(start, end);
        if (!slice.trim()) continue;
        segments.push({
          id: segments.length,
          page: page.number,
          block: block.index,
          role: block.role ?? "paragraph",
          start,
          end,
          text: slice,
          words: countWords(slice),
        });
      }
    }
  }
  return segments;
}

/** Index of the first segment of a given page/block, or -1. */
export function findSegment(segments, page, block) {
  return segments.findIndex((s) => s.page === page && (block === undefined || s.block === block));
}

/**
 * Map a character offset in a block's displayed text to a playback position:
 * { index, offset } where offset is snapped back to the start of the clicked word.
 * Offsets past the end of the block land on its last word. Returns null if the block
 * has no segments.
 */
export function locate(segments, page, block, charOffset = 0) {
  let last = -1;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (s.page !== page || s.block !== block) {
      if (last !== -1) break;
      continue;
    }
    last = i;
    if (charOffset < s.end) {
      return { index: i, offset: wordStartBefore(s.text, Math.max(0, charOffset - s.start)) };
    }
  }
  if (last === -1) return null;
  const text = segments[last].text.trimEnd();
  return { index: last, offset: wordStartBefore(text, text.length) };
}
