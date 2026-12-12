import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, LIMITS, sanitizePrefs } from "./preferences.js";

describe("sanitizePrefs", () => {
  it("returns defaults for missing or non-object input", () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs("junk")).toEqual(DEFAULT_PREFS);
  });

  it("clamps numbers to their limits", () => {
    const p = sanitizePrefs({ fontSize: 999, lineHeight: 0 });
    expect(p.fontSize).toBe(LIMITS.fontSize.max);
    expect(p.lineHeight).toBe(LIMITS.lineHeight.min);
  });

  it("rejects unknown choices and wrong types", () => {
    const p = sanitizePrefs({ theme: "neon", fontFamily: "comic", preserveLineBreaks: "yes", fontSize: "20" });
    expect(p.theme).toBe(DEFAULT_PREFS.theme);
    expect(p.fontFamily).toBe(DEFAULT_PREFS.fontFamily);
    expect(p.preserveLineBreaks).toBe(DEFAULT_PREFS.preserveLineBreaks);
    expect(p.fontSize).toBe(DEFAULT_PREFS.fontSize);
  });

  it("keeps valid values and drops unknown keys", () => {
    const p = sanitizePrefs({ theme: "dark", fontFamily: "sans", preserveLineBreaks: true, evil: 1 });
    expect(p).toMatchObject({ theme: "dark", fontFamily: "sans", preserveLineBreaks: true });
    expect(p).not.toHaveProperty("evil");
  });
});

describe("listen preferences", () => {
  it("validates rate, voice and follow-along", () => {
    expect(sanitizePrefs({ rate: 9 }).rate).toBe(LIMITS.rate.max);
    expect(sanitizePrefs({ voiceURI: "Microsoft Aria" }).voiceURI).toBe("Microsoft Aria");
    expect(sanitizePrefs({ voiceURI: 42 }).voiceURI).toBeNull();
    expect(sanitizePrefs({ followAlong: false }).followAlong).toBe(false);
  });
});
