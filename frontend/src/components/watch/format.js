export function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "–";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export const pageRangeLabel = (a, b) => (a === b ? `Page ${a}` : `Pages ${a}–${b}`);

/** Words on pages a..b (inclusive), for time estimates. */
export function wordsInRange(pages, a, b) {
  let words = 0;
  for (const page of pages) {
    if (page.number < a || page.number > b) continue;
    for (const block of page.blocks) words += block.text.split(/\s+/).filter(Boolean).length;
  }
  return words;
}

// Server narration speed at 1× (matches backend BASE_WPM) plus slide pauses.
export const NARRATION_WPM = 175;
