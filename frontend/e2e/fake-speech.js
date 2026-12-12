// Injected into the page before the app loads. Headless browsers often have no voices
// (and real speech would make tests slow and flaky), so this replaces speechSynthesis
// with a deterministic engine: each word "takes" 40 ms, with boundary and end events,
// just like a real voice that reports word positions.
export function installFakeSpeech() {
  const WORD_MS = 40;
  const voices = [{ name: "Test Voice (Natural)", lang: "en-US", voiceURI: "test-voice", localService: true, default: true }];
  let current = null;
  let timers = [];

  const clear = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };

  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.rate = 1;
      this.voice = null;
      this.lang = "";
    }
  }

  const synth = {
    spoken: [],
    get speaking() {
      return current !== null;
    },
    getVoices: () => voices,
    addEventListener() {},
    removeEventListener() {},
    speak(u) {
      clear();
      current = u;
      synth.spoken.push(u.text);
      timers.push(setTimeout(() => u.onstart?.({}), 0));
      const words = [...u.text.matchAll(/\S+/g)];
      words.forEach((m, i) => {
        timers.push(
          setTimeout(() => u.onboundary?.({ name: "word", charIndex: m.index, charLength: m[0].length }), (i * WORD_MS) / u.rate),
        );
      });
      timers.push(
        setTimeout(() => {
          if (current === u) current = null;
          u.onend?.({});
        }, (words.length * WORD_MS) / u.rate + 5),
      );
    },
    cancel() {
      const u = current;
      clear();
      current = null;
      u?.onerror?.({ error: "interrupted" });
    },
    pause() {},
    resume() {},
  };

  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = FakeUtterance;
}
