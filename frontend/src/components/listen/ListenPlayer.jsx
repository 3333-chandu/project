import { useState } from "react";
import { STATUS } from "../../lib/speech/controller.js";
import { isNaturalVoice } from "../../lib/speech/voices.js";

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const langPrefix = (lang) => (lang || "").toLowerCase().split(/[-_]/)[0];

function VoiceSelect({ voices, voice, lang, onChange }) {
  if (!voices.length) {
    // Voices often arrive a moment after page load; until then (or if the system
    // reports none) speech still works with the engine's default voice.
    return (
      <select aria-label="Voice" disabled title="Your system has not reported any voices yet">
        <option>Browser default voice</option>
      </select>
    );
  }
  const mine = voices.filter((v) => langPrefix(v.lang) === langPrefix(lang));
  const others = voices.filter((v) => langPrefix(v.lang) !== langPrefix(lang));
  const option = (v) => (
    <option key={v.voiceURI} value={v.voiceURI}>
      {v.name} ({v.lang}){isNaturalVoice(v) ? " ★" : ""}
    </option>
  );
  return (
    <select
      aria-label="Voice"
      className="voice-select"
      value={voice?.voiceURI ?? ""}
      onChange={(e) => onChange(e.target.value)}
      title="★ = natural-sounding voice"
    >
      {mine.length > 0 && <optgroup label="Your language">{mine.map(option)}</optgroup>}
      {others.length > 0 && <optgroup label="Other languages">{others.map(option)}</optgroup>}
    </select>
  );
}

function CodeQuestion({ lines, onAnswer }) {
  const [always, setAlways] = useState(false);
  return (
    <div className="code-question" role="alertdialog" aria-label="Read this code aloud?">
      <span>
        <strong>Code example</strong> · {lines === 1 ? "1 line" : `${lines} lines`}. Read it aloud?
      </span>
      <button className="primary-btn" onClick={() => onAnswer("read", always)}>Read it</button>
      <button className="tool-btn" onClick={() => onAnswer("skip", always)}>Skip it</button>
      <label className="small follow">
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
        Do this every time
      </label>
    </div>
  );
}

export default function ListenPlayer({
  state,
  total,
  current,
  controls,
  remainingMinutes,
  rate,
  onRateChange,
  voices,
  voice,
  lang,
  onVoiceChange,
  followAlong,
  onFollowChange,
  highlightWords,
  onHighlightWordsChange,
  codeAloud,
  onCodeAloudChange,
  onAnswerCode,
}) {
  const playing = state.status === STATUS.PLAYING;
  const statusText = {
    [STATUS.IDLE]: "Ready",
    [STATUS.PLAYING]: "Reading aloud",
    [STATUS.PAUSED]: "Paused",
    [STATUS.ASKING]: "Waiting for your answer",
    [STATUS.ENDED]: "Finished",
  }[state.status];

  return (
    <div className="listen-player" role="region" aria-label="Audio player">
      <div className="player-row">
        <div className="transport">
          <button className="tool-btn" onClick={controls.previous} disabled={state.index <= 0} aria-label="Previous paragraph" title="Previous (←)">⏮</button>
          <button
            className="play-btn"
            onClick={controls.toggle}
            aria-label={playing ? "Pause" : "Play"}
            title={playing ? "Pause (Space)" : "Play (Space)"}
          >
            {playing ? "❚❚" : "▶"}
          </button>
          <button className="tool-btn" onClick={controls.next} disabled={state.index >= total - 1} aria-label="Next paragraph" title="Next (→)">⏭</button>
          <button className="tool-btn" onClick={controls.stop} disabled={state.status === STATUS.IDLE && state.index === 0} aria-label="Stop" title="Stop">■</button>
        </div>

        <div className="player-status" aria-live="polite">
          <strong>{statusText}</strong>
          <span className="muted small">
            {current ? ` · Page ${current.page} · Part ${state.index + 1} of ${total}` : ""}
            {` · ~${remainingMinutes} min left`}
          </span>
        </div>

        <div className="player-options">
          <label className="small">
            Speed{" "}
            <select aria-label="Speed" value={rate} onChange={(e) => onRateChange(Number(e.target.value))}>
              {RATES.map((r) => (
                <option key={r} value={r}>{r}×</option>
              ))}
            </select>
          </label>
          {codeAloud && (
            <label className="small">
              Code{" "}
              <select aria-label="Code" value={codeAloud} onChange={(e) => onCodeAloudChange(e.target.value)}>
                <option value="ask">Ask me</option>
                <option value="read">Read it</option>
                <option value="skip">Skip it</option>
              </select>
            </label>
          )}
          <VoiceSelect voices={voices} voice={voice} lang={lang} onChange={onVoiceChange} />
          <label className="small follow">
            <input type="checkbox" checked={followAlong} onChange={(e) => onFollowChange(e.target.checked)} />
            Follow along
          </label>
          <label className="small follow" title={state.wordSource === "estimate" ? "This voice doesn't report word timings, so word positions are estimated" : undefined}>
            <input type="checkbox" checked={highlightWords} onChange={(e) => onHighlightWordsChange(e.target.checked)} />
            Highlight words{state.wordSource === "estimate" ? " (estimated)" : ""}
          </label>
        </div>
      </div>

      <input
        className="seek"
        type="range"
        min={0}
        max={Math.max(0, total - 1)}
        value={state.index}
        onChange={(e) => controls.seek(Number(e.target.value))}
        aria-label="Position in document"
        aria-valuetext={current ? `Page ${current.page}, part ${state.index + 1} of ${total}` : undefined}
      />

      {state.status === STATUS.ASKING && <CodeQuestion key={state.index} lines={current.lines} onAnswer={onAnswerCode} />}
      {state.error && <p className="error" role="alert">{state.error}</p>}
    </div>
  );
}
