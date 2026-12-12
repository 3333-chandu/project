// Playback engine on top of the Web Speech API (window.speechSynthesis).
//
// Design notes
// - Pause is implemented as cancel + remember the current word; resume re-speaks the
//   segment from that word. Native speechSynthesis.pause()/resume() is unreliable across
//   browsers (Chrome drops paused utterances, some voices ignore pause), so we avoid it.
// - Every utterance carries a "generation" number. cancel() fires end/error events for
//   the cancelled utterance in some browsers; events from an old generation are ignored,
//   so they can never advance playback twice.
// - The current utterance is kept on `this.current` so it is not garbage-collected
//   mid-speech (a Chrome bug that makes `onend` never fire).
// - Rate/voice changes take effect immediately by restarting at the current word.
//
// Word synchronisation
// - Most voices fire `boundary` events with the character index of each spoken word;
//   those drive the highlight directly (wordSource "voice").
// - Some voices (e.g. Chrome's online "Google" voices) fire none. If no boundary arrives
//   shortly after speech starts, a timer estimates the current word from elapsed time
//   (wordSource "estimate"). The speaking speed used for the estimate is calibrated from
//   how long previous utterances actually took. Segments are short, so any drift is
//   corrected at the start of the next segment.
// - Voices that are known to fire boundaries never start the estimator.

import { wordAt, wordRanges } from "./words.js";

export const STATUS = Object.freeze({
  IDLE: "idle",
  PLAYING: "playing",
  PAUSED: "paused",
  ENDED: "ended",
});

const IGNORED_ERRORS = new Set(["interrupted", "canceled"]);

// Timing estimator settings.
export const ESTIMATE_DELAY_MS = 700; // wait this long for a real boundary first
const ESTIMATE_TICK_MS = 100;
const DEFAULT_CHARS_PER_SECOND = 15; // at rate 1
const CPS_LIMITS = [5, 40];
const MIN_CALIBRATION_MS = 800;

const voiceKey = (voice) => voice?.voiceURI ?? "__default__";

export function isSpeechSupported(win = globalThis) {
  return Boolean(win.speechSynthesis && win.SpeechSynthesisUtterance);
}

const INITIAL_STATE = Object.freeze({
  status: STATUS.IDLE,
  index: 0, // current segment
  charIndex: 0, // resume position within the segment
  word: null, // {start, end} within the segment text, or null
  wordSource: null, // "voice" | "estimate" | null
  error: null,
});

export class SpeechController {
  constructor({
    synth = globalThis.speechSynthesis,
    Utterance = globalThis.SpeechSynthesisUtterance,
    onChange,
    now = () => Date.now(),
    estimate = true,
  } = {}) {
    this.synth = synth;
    this.Utterance = Utterance;
    this.onChange = onChange;
    this.now = now;
    this.estimateEnabled = estimate;
    this.segments = [];
    this.rate = 1;
    this.voice = null;
    this.generation = 0;
    this.current = null;
    this.timer = null;
    this.charsPerSecond = DEFAULT_CHARS_PER_SECOND;
    this.voicesWithBoundaries = new Set();
    this.state = { ...INITIAL_STATE };
  }

  _set(patch) {
    this.state = { ...this.state, ...patch };
    this.onChange?.(this.state);
  }

  _clearTimer() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  _halt() {
    this.generation += 1;
    this.current = null;
    this._clearTimer();
    this.synth.cancel();
  }

  load(segments) {
    this._halt();
    this.segments = segments;
    this._set({ ...INITIAL_STATE });
  }

  /** Speak segment `index`, starting `offset` characters into it. */
  play(index = this.state.index, offset = 0) {
    if (!this.segments.length) return;
    index = Math.min(this.segments.length - 1, Math.max(0, index));
    if (this.state.status === STATUS.ENDED && index === this.state.index && offset === 0 && index === this.segments.length - 1) {
      index = 0; // pressing play after the end starts over
    }
    this._halt();
    const gen = this.generation;
    const segment = this.segments[index];
    const text = segment.text.slice(offset);

    this._set({ status: STATUS.PLAYING, index, charIndex: offset, word: null, wordSource: null, error: null });
    if (!text.trim()) {
      this._advance(index);
      return;
    }

    const key = voiceKey(this.voice);
    const timing = { startedAt: this.now(), sawBoundary: false };

    const u = new this.Utterance(text);
    u.rate = this.rate;
    if (this.voice) {
      u.voice = this.voice;
      u.lang = this.voice.lang;
    }
    u.onstart = () => {
      if (gen !== this.generation) return;
      timing.startedAt = this.now();
      this._scheduleEstimate(gen, text, offset, timing, key);
    };
    u.onboundary = (e) => {
      if (gen !== this.generation || (e.name && e.name !== "word")) return;
      timing.sawBoundary = true;
      this.voicesWithBoundaries.add(key);
      this._clearTimer();
      const w = wordAt(text, e.charIndex, e.charLength ?? 0);
      if (!w) return;
      this._set({
        charIndex: offset + w.start,
        word: { start: offset + w.start, end: offset + w.end },
        wordSource: "voice",
      });
    };
    u.onend = () => {
      if (gen !== this.generation) return;
      this._calibrate(text, timing);
      this._advance(index);
    };
    u.onerror = (e) => {
      if (gen !== this.generation || IGNORED_ERRORS.has(e.error)) return;
      this.current = null;
      this._clearTimer();
      this._set({ status: STATUS.PAUSED, error: describeError(e.error) });
    };
    this.current = u;
    this.synth.speak(u);
    // Not every browser fires `start`; schedule from speak() and let onstart reschedule.
    this._scheduleEstimate(gen, text, offset, timing, key);
  }

  /** Start estimating word positions unless the voice reports real boundaries. */
  _scheduleEstimate(gen, text, offset, timing, key) {
    if (!this.estimateEnabled || this.voicesWithBoundaries.has(key)) return;
    this._clearTimer();
    const words = wordRanges(text);
    if (!words.length) return;

    const tick = () => {
      if (gen !== this.generation || timing.sawBoundary) return;
      const elapsed = (this.now() - timing.startedAt) / 1000;
      const position = elapsed * this.charsPerSecond * this.rate;
      let w = words[0];
      for (const candidate of words) {
        if (candidate.start <= position) w = candidate;
        else break;
      }
      if (this.state.word?.start !== offset + w.start) {
        this._set({
          charIndex: offset + w.start,
          word: { start: offset + w.start, end: offset + w.end },
          wordSource: "estimate",
        });
      }
      this.timer = setTimeout(tick, ESTIMATE_TICK_MS);
    };
    this.timer = setTimeout(tick, ESTIMATE_DELAY_MS);
  }

  /** Learn the voice's real speed from a completed utterance. */
  _calibrate(text, timing) {
    const ms = this.now() - timing.startedAt;
    if (ms < MIN_CALIBRATION_MS) return;
    const measured = text.length / (ms / 1000) / this.rate;
    const blended = this.charsPerSecond * 0.6 + measured * 0.4;
    this.charsPerSecond = Math.min(CPS_LIMITS[1], Math.max(CPS_LIMITS[0], blended));
  }

  _advance(index) {
    this._clearTimer();
    if (index + 1 < this.segments.length) {
      this.play(index + 1);
    } else {
      this.current = null;
      this._set({ status: STATUS.ENDED, charIndex: 0, word: null, wordSource: null });
    }
  }

  pause() {
    if (this.state.status !== STATUS.PLAYING) return;
    this._halt();
    this._set({ status: STATUS.PAUSED });
  }

  resume() {
    if (this.state.status === STATUS.PAUSED) this.play(this.state.index, this.state.charIndex);
    else if (this.state.status !== STATUS.PLAYING) this.play(this.state.index);
  }

  toggle() {
    if (this.state.status === STATUS.PLAYING) this.pause();
    else this.resume();
  }

  stop() {
    this._halt();
    this._set({ ...INITIAL_STATE });
  }

  /** Jump to a segment. Keeps playing if playing; otherwise just moves the cursor. */
  seek(index) {
    if (!this.segments.length) return;
    const target = Math.min(this.segments.length - 1, Math.max(0, index));
    if (this.state.status === STATUS.PLAYING) {
      this.play(target);
    } else {
      this._set({
        index: target,
        charIndex: 0,
        word: null,
        wordSource: null,
        status: this.state.status === STATUS.ENDED ? STATUS.PAUSED : this.state.status,
      });
    }
  }

  /**
   * Place the cursor at a saved position without speaking. The next play/resume starts
   * from exactly this word (used to restore reading progress).
   */
  cue(index, offset = 0) {
    if (!this.segments.length) return;
    this._halt();
    const target = Math.min(this.segments.length - 1, Math.max(0, index));
    const text = this.segments[target].text;
    this._set({
      status: STATUS.PAUSED,
      index: target,
      charIndex: Math.min(Math.max(0, offset), text.length),
      word: null,
      wordSource: null,
      error: null,
    });
  }

  next() {
    this.seek(this.state.index + 1);
  }

  previous() {
    this.seek(this.state.index - 1);
  }

  _restartAtCurrentWord() {
    if (this.state.status === STATUS.PLAYING) this.play(this.state.index, this.state.charIndex);
  }

  setRate(rate) {
    if (rate === this.rate) return;
    this.rate = rate;
    this._restartAtCurrentWord();
  }

  setVoice(voice) {
    const same = voiceKey(voice) === voiceKey(this.voice);
    this.voice = voice;
    // Browsers re-create voice objects when the voice list reloads; only a different
    // voice should interrupt speech.
    if (!same) this._restartAtCurrentWord();
  }

  dispose() {
    this._halt();
    this.onChange = null;
  }
}

function describeError(code) {
  switch (code) {
    case "not-allowed":
      return "The browser blocked speech. Press play again to start.";
    case "network":
      return "The selected voice needs an internet connection. Try a different voice.";
    case "voice-unavailable":
    case "language-unavailable":
      return "The selected voice is unavailable. Choose another voice.";
    case "synthesis-unavailable":
    case "audio-hardware":
      return "No speech engine or audio output is available on this device.";
    default:
      return "Speech stopped unexpectedly. Press play to continue.";
  }
}
