// One speech engine for the player, whichever voice is chosen.
//
// - Natural voices come from the ReadLess server as short audio clips (free, offline).
// - Other voices are the browser's own (window.speechSynthesis).
//
// It has the same shape as speechSynthesis, so SpeechController works with either.
// Natural voices do not report word positions. Each clip's exact length is known, so
// word times are worked out from the clip and checked against the audio clock.

import { fetchSpeech, listListenVoices } from "../../api/client.js";
import { wordRanges } from "./words.js";

const TICK_MS = 40;
const CACHE_SIZE = 40;
const CLIP_TIMEOUT_MS = 15000;
const SENTENCE_GAP_MS = 220; // clips are trimmed, so add the natural pause back

export class Utterance {
  constructor(text) {
    this.text = text;
    this.rate = 1;
    this.voice = null;
    this.lang = "";
  }
}

/** When each word starts, as a share (0–1) of the clip. Longer words and pauses take longer. */
export function wordTimes(text) {
  const words = wordRanges(text);
  const weights = words.map(({ start, end }) => {
    const word = text.slice(start, end);
    const pause = /[.!?…]["'”’)\]]*$/.test(word) ? 5 : /[,;:]$/.test(word) ? 2.5 : 0;
    return { speak: 1.5 + word.length, pause };
  });
  // The pause after the last word was trimmed from the clip.
  const total = weights.reduce((sum, w, i) => sum + w.speak + (i < weights.length - 1 ? w.pause : 0), 0);
  let at = 0;
  return words.map((word, i) => {
    const time = at / total;
    at += weights[i].speak + weights[i].pause;
    return { ...word, time };
  });
}

const browserSynth = () => globalThis.speechSynthesis;

export class HybridSynth {
  constructor() {
    this.natural = [];
    this.listeners = new Set();
    this.clips = new Map(); // "voice|text" -> Promise<object URL>
    this.token = 0;
    this.audio = null;
    this.timer = null;
    this.native = null; // keeps the browser utterance alive while it is spoken
    this.notify = () => this.listeners.forEach((fn) => fn());
  }

  /** Ask the server which natural voices it has. Without any, only browser voices are offered. */
  async loadNaturalVoices() {
    try {
      const voices = await listListenVoices();
      this.natural = voices.map((v) => ({
        name: v.name,
        lang: v.languages[0] ?? "en-US",
        voiceURI: v.id,
        localService: true,
        natural: true,
      }));
      if (this.natural.length) this.notify();
    } catch {
      /* the server is unreachable or older: browser voices still work */
    }
  }

  getVoices() {
    return [...this.natural, ...(browserSynth()?.getVoices?.() ?? [])];
  }

  addEventListener(type, fn) {
    if (type !== "voiceschanged") return;
    if (!this.listeners.size) browserSynth()?.addEventListener?.(type, this.notify);
    this.listeners.add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.delete(fn);
    if (!this.listeners.size) browserSynth()?.removeEventListener?.(type, this.notify);
  }

  clip(text, voice) {
    const key = `${voice.voiceURI}|${text}`;
    let clip = this.clips.get(key);
    if (!clip) {
      const get = () => fetchSpeech(text, voice.voiceURI, AbortSignal.timeout(CLIP_TIMEOUT_MS));
      clip = get().catch(get).then((blob) => URL.createObjectURL(blob));
      clip.catch(() => this.clips.delete(key)); // allow another try
      this.clips.set(key, clip);
      if (this.clips.size > CACHE_SIZE) {
        const [oldest, old] = this.clips.entries().next().value;
        this.clips.delete(oldest);
        old.then((url) => URL.revokeObjectURL(url)).catch(() => {});
      }
    }
    return clip;
  }

  /** Fetch a passage ahead of time so playback doesn't pause between passages. */
  prefetch(text, voice) {
    if (voice?.natural && text.trim()) this.clip(text, voice).catch(() => {});
  }

  speak(u) {
    if (u.voice?.natural) this.speakNatural(u);
    else this.speakNative(u);
  }

  speakNative(u) {
    const native = new globalThis.SpeechSynthesisUtterance(u.text);
    native.rate = u.rate;
    if (u.voice) native.voice = u.voice;
    if (u.lang) native.lang = u.lang;
    for (const name of ["onstart", "onboundary", "onend", "onerror"]) native[name] = u[name];
    this.native = native;
    browserSynth().speak(native);
  }

  async speakNatural(u) {
    const token = ++this.token;
    const current = () => token === this.token;
    // A resumed passage plays the same clip from the right word, so nothing is re-recorded.
    const full = u.passage ?? u.text;
    const offset = u.passage ? (u.offset ?? 0) : 0;
    try {
      const url = await this.clip(full, u.voice);
      if (!current()) return;
      const audio = new Audio(url);
      this.audio = audio;
      const ended = new Promise((resolve, reject) => {
        audio.onended = resolve;
        audio.onerror = () => reject(new Error("playback"));
      });
      ended.catch(() => {});
      await new Promise((resolve, reject) => {
        if (audio.readyState >= 1) resolve();
        audio.onloadedmetadata = resolve;
        audio.addEventListener("error", () => reject(new Error("load")), { once: true });
      });
      if (!current()) return;
      const times = wordTimes(full).filter((w) => w.end > offset);
      if (offset && times.length) audio.currentTime = times[0].time * audio.duration;
      audio.playbackRate = u.rate; // browsers keep the pitch when the speed changes
      await audio.play();
      if (!current()) return;
      u.onstart?.({});
      let next = 0;
      this.timer = setInterval(() => {
        let word = null;
        while (next < times.length && times[next].time * audio.duration <= audio.currentTime + 0.02) word = times[next++];
        if (word && current()) {
          const start = Math.max(word.start, offset);
          u.onboundary?.({ name: "word", charIndex: start - offset, charLength: word.end - start, estimated: true });
        }
      }, TICK_MS);
      await ended;
      if (!current()) return;
      clearInterval(this.timer);
      await new Promise((resolve) => setTimeout(resolve, SENTENCE_GAP_MS / u.rate));
      if (current()) u.onend?.({});
    } catch (err) {
      if (!current()) return;
      this.stopAudio();
      u.onerror?.({ error: err?.name === "NotAllowedError" ? "not-allowed" : "natural-voice" });
    }
  }

  stopAudio() {
    clearInterval(this.timer);
    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.pause();
      this.audio = null;
    }
  }

  cancel() {
    this.token += 1;
    this.stopAudio();
    browserSynth()?.cancel();
  }
}
