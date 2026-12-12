// Minimal stand-ins for speechSynthesis / SpeechSynthesisUtterance.
// Tests drive playback by calling finish(), boundary() or fail() on the fake synth.

export class FakeUtterance {
  constructor(text) {
    this.text = text;
    this.rate = 1;
    this.voice = null;
    this.lang = "";
  }
}

export class FakeSynth {
  constructor(voices = []) {
    this.voices = voices;
    this.spoken = [];
    this.cancelCount = 0;
    this.listeners = new Map();
  }

  get current() {
    return this.spoken[this.spoken.length - 1] ?? null;
  }

  speak(u) {
    this.spoken.push(u);
  }

  cancel() {
    this.cancelCount += 1;
    // Like Chrome, report the cancelled utterance as interrupted.
    const u = this.current;
    if (u && !u.done) {
      u.done = true;
      u.onerror?.({ error: "interrupted" });
    }
  }

  getVoices() {
    return this.voices;
  }

  addEventListener(type, fn) {
    this.listeners.set(type, fn);
  }

  removeEventListener(type) {
    this.listeners.delete(type);
  }

  // --- test helpers ---
  start() {
    this.current.onstart?.({});
  }

  finish() {
    const u = this.current;
    u.done = true;
    u.onend?.({});
  }

  boundary(charIndex, charLength = 1) {
    this.current.onboundary?.({ name: "word", charIndex, charLength });
  }

  fail(error) {
    const u = this.current;
    u.done = true;
    u.onerror?.({ error });
  }
}

export function installFakeSpeech(voices) {
  const synth = new FakeSynth(voices);
  window.speechSynthesis = synth;
  window.SpeechSynthesisUtterance = FakeUtterance;
  return synth;
}

export function removeFakeSpeech() {
  delete window.speechSynthesis;
  delete window.SpeechSynthesisUtterance;
}
