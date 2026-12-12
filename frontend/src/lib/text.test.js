import { describe, expect, it } from "vitest";
import { makeDocument } from "../test/fixtures.js";
import { buildContents, displayText, findMatches, readingMinutes, reflow, splitByMatches, splitForSpeech } from "./text.js";

describe("reflow", () => {
  it("joins visual line breaks with a single space", () => {
    expect(reflow("one two\nthree four\nfive")).toBe("one two three four five");
  });

  it("keeps the hyphen and joins without a space at a hyphenated line end", () => {
    expect(reflow("a well-\nknown fact")).toBe("a well-known fact");
  });

  it("keeps a space when the next line starts with a capital (likely a real dash/compound)", () => {
    expect(reflow("Jean-\nPaul")).toBe("Jean- Paul");
  });

  it("drops leading indentation and blank lines but never other characters", () => {
    const original = "Alpha,  beta;\n   gamma — “delta”\n\nε";
    const out = reflow(original);
    expect(out).toBe("Alpha,  beta; gamma — “delta” ε");
    // Every non-whitespace character survives, in order.
    expect(out.replace(/\s/g, "")).toBe(original.replace(/\s/g, ""));
  });

  it("returns single-line text unchanged", () => {
    expect(reflow("unchanged text.")).toBe("unchanged text.");
  });
});

describe("displayText", () => {
  it("returns the stored text verbatim when line breaks are preserved", () => {
    const block = { text: "a\nb" };
    expect(displayText(block, true)).toBe("a\nb");
    expect(displayText(block, false)).toBe("a b");
  });
});

describe("findMatches", () => {
  const { pages } = makeDocument().content;

  it("finds case-insensitive matches across pages in reading order", () => {
    const matches = findMatches(pages, "FOX");
    expect(matches.map((m) => [m.page, m.block])).toEqual([[1, 1], [3, 1]]);
    expect(matches.map((m) => m.id)).toEqual([0, 1]);
  });

  it("matches phrases that span a reflowed line break", () => {
    expect(findMatches(pages, "jumps over")).toHaveLength(1);
    expect(findMatches(pages, "jumps over", true)).toHaveLength(0);
  });

  it("ignores queries shorter than two characters", () => {
    expect(findMatches(pages, "a")).toEqual([]);
    expect(findMatches(pages, "   ")).toEqual([]);
  });

  it("finds multiple non-overlapping matches in one block", () => {
    const p = [{ number: 1, blocks: [{ index: 0, text: "aaaa" }] }];
    expect(findMatches(p, "aa").map((m) => m.start)).toEqual([0, 2]);
  });
});

describe("splitByMatches", () => {
  it("splits text into plain and highlighted segments that rejoin to the original", () => {
    const text = "the fox and the fox";
    const segs = splitByMatches(text, [
      { id: 4, start: 4, end: 7 },
      { id: 5, start: 16, end: 19 },
    ]);
    expect(segs.map((s) => s.text).join("")).toBe(text);
    expect(segs.filter((s) => s.matchId !== null).map((s) => s.matchId)).toEqual([4, 5]);
  });
});

describe("buildContents", () => {
  it("falls back to detected headings when the PDF has no outline", () => {
    const { content } = makeDocument();
    const contents = buildContents(content);
    expect(contents.source).toBe("headings");
    expect(contents.entries.map((e) => [e.title, e.page])).toEqual([["Introduction", 1], ["Conclusion", 3]]);
  });

  it("prefers the PDF outline when present", () => {
    const { content } = makeDocument({ outline: [{ level: 1, title: "Part I", page: 2 }] });
    const contents = buildContents(content);
    expect(contents.source).toBe("outline");
    expect(contents.entries[0]).toMatchObject({ title: "Part I", page: 2, level: 1 });
  });
});

describe("readingMinutes", () => {
  it("rounds and never returns less than a minute", () => {
    expect(readingMinutes(10)).toBe(1);
    expect(readingMinutes(2300)).toBe(10);
  });
});

describe("splitForSpeech", () => {
  const text = "Before. The quick brown fox. After.";
  const sentenceStart = 8;
  const sentenceEnd = 29;

  it("marks the sentence and the word, rejoining to the original text", () => {
    const parts = splitForSpeech(text, { sentenceStart, sentenceEnd, wordStart: 18, wordEnd: 23 });
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(parts.find((p) => p.kind === "word").text).toBe("brown");
    expect(parts.filter((p) => p.kind === "sentence").map((p) => p.text).join("|")).toBe("The quick | fox. ");
  });

  it("marks only the sentence when no word is known", () => {
    const parts = splitForSpeech(text, { sentenceStart, sentenceEnd });
    expect(parts.map((p) => p.kind)).toEqual(["plain", "sentence", "plain"]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
  });

  it("clamps out-of-range offsets instead of breaking the text", () => {
    const parts = splitForSpeech(text, { sentenceStart: -5, sentenceEnd: 999, wordStart: 990, wordEnd: 1200 });
    expect(parts.map((p) => p.text).join("")).toBe(text);
  });
});
