import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "readless.readerPrefs";

export const DEFAULT_PREFS = Object.freeze({
  fontSize: 18, // px
  lineHeight: 1.7,
  fontFamily: "serif", // serif | sans
  theme: "light", // light | sepia | dark
  preserveLineBreaks: false, // show the PDF's original line breaks instead of reflowing
  showContents: true,
  // Listen Mode
  rate: 1,
  voiceURI: null, // null = pick the best voice for the document automatically
  followAlong: true, // keep the paragraph being read in view
  highlightWords: true, // highlight each word as it is spoken
  codeAloud: "ask", // on reaching code: ask | read | skip
});

// "Reset to defaults" in the reading settings only resets how text looks.
const DISPLAY_KEYS = ["fontSize", "lineHeight", "fontFamily", "theme", "preserveLineBreaks"];

export const LIMITS = Object.freeze({
  fontSize: { min: 14, max: 28, step: 1 },
  lineHeight: { min: 1.3, max: 2.2, step: 0.1 },
  rate: { min: 0.5, max: 2, step: 0.25 },
});

const CHOICES = {
  fontFamily: ["serif", "sans"],
  theme: ["light", "sepia", "dark"],
  codeAloud: ["ask", "read", "skip"],
};

const clamp = (v, { min, max }) => Math.min(max, Math.max(min, v));

/** Merge stored values over defaults, discarding anything invalid or unknown. */
export function sanitizePrefs(raw) {
  const p = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== "object") return p;
  for (const key of ["fontSize", "lineHeight", "rate"]) {
    if (Number.isFinite(raw[key])) p[key] = clamp(raw[key], LIMITS[key]);
  }
  for (const key of Object.keys(CHOICES)) {
    if (CHOICES[key].includes(raw[key])) p[key] = raw[key];
  }
  for (const key of ["preserveLineBreaks", "showContents", "followAlong", "highlightWords"]) {
    if (typeof raw[key] === "boolean") p[key] = raw[key];
  }
  if (typeof raw.voiceURI === "string" && raw.voiceURI.length < 500) p.voiceURI = raw.voiceURI;
  return p;
}

function load() {
  try {
    return sanitizePrefs(JSON.parse(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** Reader preferences persisted in localStorage (per browser, not per document). */
export function usePreferences() {
  const [prefs, setPrefs] = useState(load);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      /* storage full or disabled: preferences just won't persist */
    }
  }, [prefs]);

  const update = useCallback((patch) => setPrefs((p) => sanitizePrefs({ ...p, ...patch })), []);
  const reset = useCallback(
    () => setPrefs((p) => ({ ...p, ...Object.fromEntries(DISPLAY_KEYS.map((k) => [k, DEFAULT_PREFS[k]])) })),
    [],
  );

  return [prefs, update, reset];
}
