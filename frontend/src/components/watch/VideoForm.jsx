import { useMemo, useState } from "react";
import { NARRATION_WPM, formatDuration, wordsInRange } from "./format.js";

export const MAX_VIDEO_PAGES = 50; // backend default (READLESS_MAX_VIDEO_PAGES)
const RATES = [0.75, 1, 1.25, 1.5];

export default function VideoForm({ content, voices, busy, disabled, onSubmit, initial }) {
  const pageCount = content.pages.length;
  const [start, setStart] = useState(initial?.start_page ?? 1);
  const [end, setEnd] = useState(initial?.end_page ?? Math.min(pageCount, MAX_VIDEO_PAGES));
  const [voice, setVoice] = useState(initial?.voice ?? "");
  const [rate, setRate] = useState(initial?.rate ?? 1);
  const [includeFigures, setIncludeFigures] = useState(initial?.include_figures ?? true);

  const [readCode, setReadCode] = useState(initial?.read_code ?? null); // null = not answered yet

  const hasCode = useMemo(
    () => content.pages.some((p) => p.number >= start && p.number <= end && p.blocks.some((b) => b.role === "code")),
    [content.pages, start, end],
  );
  const unanswered = hasCode && readCode === null;

  const problem = useMemo(() => {
    if (!Number.isInteger(start) || !Number.isInteger(end)) return "Enter page numbers.";
    if (start < 1 || end > pageCount) return `Pages must be between 1 and ${pageCount}.`;
    if (end < start) return "The end page must not be before the start page.";
    if (end - start + 1 > MAX_VIDEO_PAGES) return `A video can cover at most ${MAX_VIDEO_PAGES} pages.`;
    return null;
  }, [start, end, pageCount]);

  const words = useMemo(() => wordsInRange(content.pages, start, end), [content.pages, start, end]);
  const estimate = (words / (NARRATION_WPM * rate)) * 60 * 1.15; // + slide pauses

  const pageInput = (value, set, label) => (
    <input
      type="number"
      min={1}
      max={pageCount}
      aria-label={label}
      value={Number.isFinite(value) ? value : ""}
      onChange={(e) => set(e.target.value === "" ? NaN : Number(e.target.value))}
    />
  );

  return (
    <form
      className="video-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (problem || disabled || unanswered) return;
        onSubmit({ start_page: start, end_page: end, voice: voice || null, rate, include_figures: includeFigures,
          read_code: hasCode && readCode });
      }}
    >
      <div className="form-row">
        <span className="setting-label">Pages</span>
        <div className="page-range">
          {pageInput(start, setStart, "First page")}
          <span className="muted">to</span>
          {pageInput(end, setEnd, "Last page")}
          <span className="muted small">of {pageCount}</span>
        </div>
      </div>
      <div className="form-row">
        <label className="setting-label" htmlFor="video-voice">Narrator</label>
        <select id="video-voice" value={voice} onChange={(e) => setVoice(e.target.value)}>
          <option value="">Default voice</option>
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>
      <div className="form-row">
        <label className="setting-label" htmlFor="video-rate">Speed</label>
        <select id="video-rate" value={rate} onChange={(e) => setRate(Number(e.target.value))}>
          {RATES.map((r) => (
            <option key={r} value={r}>{r}×</option>
          ))}
        </select>
      </div>
      <label className="setting checkbox">
        <input type="checkbox" checked={includeFigures} onChange={(e) => setIncludeFigures(e.target.checked)} />
        Include figures and diagrams from the PDF
      </label>
      {hasCode && (
        <fieldset className="code-choice">
          <legend>These pages contain code. Should the narrator read it aloud?</legend>
          <label><input type="radio" name="read-code" checked={readCode === true} onChange={() => setReadCode(true)} /> Read it, line by line</label>
          <label><input type="radio" name="read-code" checked={readCode === false} onChange={() => setReadCode(false)} /> Just show it on screen</label>
        </fieldset>
      )}
      {problem ? (
        <p className="error" role="alert">{problem}</p>
      ) : (
        <p className="muted small">
          {words.toLocaleString()} words · about {formatDuration(estimate)} of video. {hasCode && readCode === false ? "Everything except the code is read" : "The text is read in full"},
          exactly as written.
        </p>
      )}
      <button className="primary-btn" type="submit" disabled={Boolean(problem) || disabled || busy || unanswered}>
        {busy ? "Starting…" : "Generate video"}
      </button>
      {disabled && <p className="muted small">A video for this document is already being generated.</p>}
    </form>
  );
}
