import { describe, expect, it } from "vitest";
import { makeDocument } from "../../test/fixtures.js";
import { reflow } from "../text.js";
import { buildPlaylist, chunkText, findSegment, locate, sentenceRanges } from "./segments.js";

const join = (text, ranges) => ranges.map((r) => text.slice(r.start, r.end)).join("");

describe("sentenceRanges", () => {
  it("tiles the text exactly", () => {
    const text = "One. Two? Three! “Four.” Five";
    const ranges = sentenceRanges(text);
    expect(join(text, ranges)).toBe(text);
    expect(ranges.length).toBeGreaterThanOrEqual(4);
  });
});

describe("chunkText", () => {
  it("returns one chunk for short text", () => {
    expect(chunkText("Short sentence. Another.", 200)).toEqual([{ start: 0, end: 24 }]);
  });

  it("groups sentences up to the limit and covers every character", () => {
    const text = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const chunks = chunkText(text, 80);
    expect(join(text, chunks)).toBe(text);
    for (const c of chunks) expect(c.end - c.start).toBeLessThanOrEqual(80);
    // Breaks fall at sentence ends.
    for (const c of chunks.slice(0, -1)) expect(text.slice(c.start, c.end).trimEnd()).toMatch(/\.$/);
  });

  it("splits a single over-long sentence at spaces or commas", () => {
    const text = `${"word ".repeat(30)}and, ${"more ".repeat(30)}end.`;
    const chunks = chunkText(text, 60);
    expect(join(text, chunks)).toBe(text);
    for (const c of chunks) expect(c.end - c.start).toBeLessThanOrEqual(60);
    for (const c of chunks.slice(0, -1)) expect(text[c.end - 1]).toBe(" ");
  });

  it("hard-splits text with no spaces", () => {
    const text = "x".repeat(130);
    const chunks = chunkText(text, 50);
    expect(join(text, chunks)).toBe(text);
    expect(chunks.map((c) => c.end - c.start)).toEqual([50, 50, 30]);
  });

  it("handles empty text", () => {
    expect(chunkText("")).toEqual([]);
  });
});

describe("buildPlaylist", () => {
  const { pages } = makeDocument().content;

  it("creates segments in reading order with exact source slices", () => {
    const segs = buildPlaylist(pages);
    expect(segs.map((s) => [s.page, s.block, s.role])).toEqual([
      [1, 0, "heading"],
      [1, 1, "paragraph"],
      [3, 0, "heading"],
      [3, 1, "paragraph"],
    ]);
    expect(segs.map((s) => s.id)).toEqual([0, 1, 2, 3]);
    const para = pages[0].blocks[1];
    expect(segs[1].text).toBe(reflow(para.text));
    expect(segs[1].words).toBe(12);
  });

  it("keeps offsets into the displayed block text for long blocks", () => {
    const long = Array.from({ length: 20 }, (_, i) => `Line ${i} has words.`).join("\n");
    const p = [{ number: 1, blocks: [{ index: 0, text: long, role: "paragraph" }] }];
    const segs = buildPlaylist(p, 60);
    const display = reflow(long);
    expect(segs.length).toBeGreaterThan(1);
    for (const s of segs) expect(display.slice(s.start, s.end)).toBe(s.text);
    expect(segs.map((s) => s.text).join("")).toBe(display);
  });

  it("finds the first segment for a page or block", () => {
    const segs = buildPlaylist(pages);
    expect(findSegment(segs, 3)).toBe(2);
    expect(findSegment(segs, 3, 1)).toBe(3);
    expect(findSegment(segs, 2)).toBe(-1);
  });
});

describe("locate", () => {
  const long = "First sentence here. Second sentence follows. Third one ends.";
  const p = [
    { number: 1, blocks: [{ index: 0, text: "Title", role: "heading" }, { index: 1, text: long, role: "paragraph" }] },
  ];
  const segs = buildPlaylist(p, 25); // forces several segments for the paragraph

  it("finds the segment and snaps to the start of the clicked word", () => {
    const at = long.indexOf("follows") + 3; // inside "follows"
    const pos = locate(segs, 1, 1, at);
    const seg = segs[pos.index];
    expect(seg.block).toBe(1);
    expect(seg.text.slice(pos.offset).startsWith("follows")).toBe(true);
  });

  it("starts at the beginning for offset 0", () => {
    expect(locate(segs, 1, 1, 0)).toEqual({ index: 1, offset: 0 });
  });

  it("lands on the last word when clicking past the end", () => {
    const pos = locate(segs, 1, 1, 9999);
    expect(segs[pos.index].text.slice(pos.offset)).toBe("ends.");
  });

  it("returns null for an unknown block", () => {
    expect(locate(segs, 1, 7, 0)).toBeNull();
  });
});
