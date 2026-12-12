import { describe, expect, it } from "vitest";
import { wordAt, wordRanges, wordStartBefore } from "./words.js";

describe("wordRanges", () => {
  it("finds runs of non-whitespace", () => {
    expect(wordRanges("  Hi, there!  ok")).toEqual([
      { start: 2, end: 5 },
      { start: 6, end: 12 },
      { start: 14, end: 16 },
    ]);
  });
});

describe("wordAt", () => {
  const text = "Hello brave new-world.";
  it("uses the reported length when given", () => {
    expect(wordAt(text, 6, 5)).toEqual({ start: 6, end: 11 });
  });
  it("finds the word end itself when no length is given", () => {
    expect(wordAt(text, 12)).toEqual({ start: 12, end: 22 });
  });
  it("skips forward over whitespace", () => {
    expect(wordAt(text, 5)).toEqual({ start: 6, end: 11 });
  });
  it("returns null past the last word", () => {
    expect(wordAt("end   ", 4)).toBeNull();
  });
});

describe("wordStartBefore", () => {
  it("moves back to the start of the word", () => {
    expect(wordStartBefore("Hello brave world", 9)).toBe(6);
    expect(wordStartBefore("Hello brave world", 6)).toBe(6);
    expect(wordStartBefore("Hello", 3)).toBe(0);
  });
});
