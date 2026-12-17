import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSynth, FakeUtterance } from "../../test/fakeSpeech.js";
import { ESTIMATE_DELAY_MS, SpeechController, STATUS } from "./controller.js";

const segs = ["Hello there.", "Second part.", "Last bit."].map((text, id) => ({ id, text }));

describe("SpeechController", () => {
  let synth;
  let ctl;
  let changes;

  beforeEach(() => {
    synth = new FakeSynth();
    changes = [];
    ctl = new SpeechController({ synth, Utterance: FakeUtterance, onChange: (s) => changes.push(s) });
    ctl.load(segs);
  });

  afterEach(() => ctl.dispose());

  it("speaks segments in order and ends after the last", () => {
    ctl.play();
    expect(synth.current.text).toBe("Hello there.");
    expect(ctl.state.status).toBe(STATUS.PLAYING);
    synth.finish();
    expect(synth.current.text).toBe("Second part.");
    expect(ctl.state.index).toBe(1);
    synth.finish();
    synth.finish();
    expect(ctl.state.status).toBe(STATUS.ENDED);
    expect(synth.spoken).toHaveLength(3);
  });

  it("speaks the exact segment text", () => {
    ctl.play(2);
    expect(synth.current.text).toBe(segs[2].text);
  });

  it("tracks the spoken word from boundary events", () => {
    ctl.play();
    synth.boundary(6, 5);
    expect(ctl.state).toMatchObject({ charIndex: 6, word: { start: 6, end: 11 }, wordSource: "voice" });
  });

  it("works out the word length when the voice does not report it", () => {
    ctl.play();
    synth.boundary(6, 0);
    expect(ctl.state.word).toEqual({ start: 6, end: 12 }); // "there." incl. punctuation
  });

  it("ignores sentence boundaries", () => {
    ctl.play();
    synth.current.onboundary({ name: "sentence", charIndex: 6, charLength: 6 });
    expect(ctl.state.word).toBeNull();
  });

  it("pauses and resumes from the current word", () => {
    ctl.play();
    synth.boundary(6, 5);
    ctl.pause();
    expect(ctl.state.status).toBe(STATUS.PAUSED);
    const spokenBefore = synth.spoken.length;
    // The interrupted utterance must not advance playback.
    expect(ctl.state.index).toBe(0);

    ctl.resume();
    expect(synth.spoken.length).toBe(spokenBefore + 1);
    expect(synth.current.text).toBe("there.");
    // Boundaries in the resumed utterance map back to offsets in the full segment.
    synth.boundary(0, 6);
    expect(ctl.state.charIndex).toBe(6);
  });

  it("ignores end events from cancelled utterances", () => {
    ctl.play();
    const stale = synth.current;
    ctl.next(); // cancels and starts segment 1
    stale.onend({}); // late end event from the old utterance
    expect(ctl.state.index).toBe(1);
    expect(synth.current.text).toBe("Second part.");
  });

  it("restarts at the current word when the rate changes during playback", () => {
    ctl.play();
    synth.boundary(6, 5);
    ctl.setRate(1.5);
    expect(synth.current.rate).toBe(1.5);
    expect(synth.current.text).toBe("there.");
    expect(ctl.state.status).toBe(STATUS.PLAYING);
  });

  it("applies the voice and its language", () => {
    const voice = { name: "V", lang: "en-GB", voiceURI: "v" };
    ctl.setVoice(voice);
    ctl.play();
    expect(synth.current.voice).toBe(voice);
    expect(synth.current.lang).toBe("en-GB");
  });

  it("seeks without speaking when idle, and while playing keeps playing", () => {
    ctl.seek(2);
    expect(ctl.state).toMatchObject({ index: 2, status: STATUS.IDLE });
    expect(synth.spoken).toHaveLength(0);
    ctl.play();
    ctl.previous();
    expect(ctl.state).toMatchObject({ index: 1, status: STATUS.PLAYING });
    expect(synth.current.text).toBe("Second part.");
  });

  it("clamps seeks to the playlist", () => {
    ctl.seek(99);
    expect(ctl.state.index).toBe(2);
    ctl.seek(-5);
    expect(ctl.state.index).toBe(0);
  });

  it("starts over when play is pressed after the end", () => {
    ctl.play(2);
    synth.finish();
    expect(ctl.state.status).toBe(STATUS.ENDED);
    ctl.toggle();
    expect(ctl.state.index).toBe(0);
    expect(synth.current.text).toBe("Hello there.");
  });

  it("stops and resets to the beginning", () => {
    ctl.play(1);
    ctl.stop();
    expect(ctl.state).toMatchObject({ status: STATUS.IDLE, index: 0 });
    expect(synth.cancelCount).toBeGreaterThan(0);
  });

  it("reports real errors and pauses, but ignores interruptions", () => {
    ctl.play();
    synth.fail("network");
    expect(ctl.state.status).toBe(STATUS.PAUSED);
    expect(ctl.state.error).toMatch(/internet/);
    ctl.resume();
    expect(ctl.state.error).toBeNull();
    expect(ctl.state.status).toBe(STATUS.PLAYING);
  });

  it("does nothing with an empty playlist", () => {
    ctl.load([]);
    ctl.play();
    expect(synth.spoken).toHaveLength(0);
  });

  it("stops speaking and stops notifying after dispose", () => {
    ctl.play();
    const count = changes.length;
    ctl.dispose();
    synth.current.onend?.({});
    expect(changes.length).toBe(count);
  });
});

describe("SpeechController word estimate (voices without boundary events)", () => {
  let synth;
  let ctl;
  let clock;

  const text = "one two three four five six seven eight nine ten";

  beforeEach(() => {
    vi.useFakeTimers();
    clock = 0;
    synth = new FakeSynth();
    ctl = new SpeechController({ synth, Utterance: FakeUtterance, now: () => clock });
    ctl.load([{ id: 0, text }, { id: 1, text: "next segment" }]);
  });

  afterEach(() => {
    ctl.dispose();
    vi.useRealTimers();
  });

  const advance = (ms) => {
    clock += ms;
    vi.advanceTimersByTime(ms);
  };

  it("waits briefly for real boundaries, then estimates from elapsed time", () => {
    ctl.play();
    synth.start();
    advance(ESTIMATE_DELAY_MS - 50);
    expect(ctl.state.word).toBeNull();

    // 15 chars/s at rate 1: after 1s we are around character 15 -> "four" (starts at 14).
    advance(1000 - (ESTIMATE_DELAY_MS - 50));
    expect(ctl.state.wordSource).toBe("estimate");
    expect(text.slice(ctl.state.word.start, ctl.state.word.end)).toBe("four");
    expect(ctl.state.charIndex).toBe(14);
  });

  it("scales the estimate with the speech rate", () => {
    ctl.setRate(2);
    ctl.play();
    synth.start();
    advance(1000); // ~30 chars -> "seven" starts at 28
    expect(text.slice(ctl.state.word.start, ctl.state.word.end)).toBe("seven");
  });

  it("stops estimating as soon as a real boundary arrives, and skips it next time", () => {
    ctl.play();
    synth.start();
    synth.boundary(4, 3); // "two"
    advance(2000);
    expect(ctl.state).toMatchObject({ word: { start: 4, end: 7 }, wordSource: "voice" });

    synth.finish(); // next segment, same voice: no estimator at all
    synth.start();
    advance(2000);
    expect(ctl.state.word).toBeNull();
  });

  it("calibrates its speed from how long utterances really take", () => {
    ctl.play();
    synth.start();
    advance(text.length * 1000 / 30); // this voice actually speaks 30 chars/s
    synth.finish();
    expect(ctl.charsPerSecond).toBeGreaterThan(15);
    expect(ctl.charsPerSecond).toBeLessThan(30);
  });

  it("estimates relative to the resume point after a pause", () => {
    ctl.play();
    synth.start();
    advance(1000); // at "four" (14)
    ctl.pause();
    expect(ctl.state.word.start).toBe(14);
    ctl.resume();
    expect(synth.current.text).toBe(text.slice(14));
    synth.start();
    advance(ESTIMATE_DELAY_MS);
    // Positions are reported in whole-segment coordinates.
    expect(ctl.state.word.start).toBeGreaterThanOrEqual(14);
    expect(text.slice(ctl.state.word.start, ctl.state.word.end)).not.toBe("");
  });

  it("does not estimate when disabled", () => {
    const quiet = new SpeechController({ synth, Utterance: FakeUtterance, now: () => clock, estimate: false });
    quiet.load([{ id: 0, text }]);
    quiet.play();
    synth.start();
    advance(3000);
    expect(quiet.state.word).toBeNull();
    quiet.dispose();
  });

  it("clears the timer when stopped", () => {
    ctl.play();
    ctl.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("SpeechController.cue", () => {
  it("places the cursor at a saved word without speaking, then resumes there", () => {
    const synth = new FakeSynth();
    const ctl = new SpeechController({ synth, Utterance: FakeUtterance });
    ctl.load([{ id: 0, text: "First." }, { id: 1, text: "Hello brave world." }]);
    ctl.cue(1, 6);
    expect(ctl.state).toMatchObject({ status: STATUS.PAUSED, index: 1, charIndex: 6 });
    expect(synth.spoken).toHaveLength(0);
    ctl.toggle();
    expect(synth.current.text).toBe("brave world.");
    ctl.dispose();
  });
});

describe("SpeechController and code", () => {
  const code = (id, block, text) => ({ id, page: 1, block, role: "code", text, spoken: `say ${text}`, lines: 2 });
  const list = [
    { id: 0, page: 1, block: 0, text: "Intro." },
    code(1, 1, "a=1"),
    code(2, 1, "b=2"),
    { id: 3, page: 1, block: 2, text: "After." },
    code(4, 3, "c=3"),
  ];
  let synth;
  let ctl;
  beforeEach(() => {
    synth = new FakeSynth();
    ctl = new SpeechController({ synth, Utterance: FakeUtterance });
    ctl.load(list);
    ctl.play();
  });
  afterEach(() => ctl.dispose());

  it("stops at code and asks", () => {
    synth.finish();
    expect(ctl.state).toMatchObject({ status: STATUS.ASKING, index: 1 });
    expect(synth.current.text).toBe("Code example, 2 lines. Shall I read it, or skip it?");
    synth.finish(); // the question ending does not move on by itself
    expect(ctl.state.status).toBe(STATUS.ASKING);
  });

  it("reads the whole block in words once told to", () => {
    synth.finish();
    ctl.answerCode("read");
    expect(synth.current.text).toBe("say a=1");
    synth.boundary(0, 3); // positions of spoken words don't match the code on screen
    expect(ctl.state.word).toBeNull();
    synth.finish();
    expect(synth.current.text).toBe("say b=2");
    synth.finish();
    expect(synth.current.text).toBe("After.");
    synth.finish();
    expect(ctl.state).toMatchObject({ status: STATUS.ASKING, index: 4 }); // asks again for the next block
  });

  it("skips the whole block, and finishes if nothing follows", () => {
    synth.finish();
    ctl.answerCode("skip");
    expect(synth.current.text).toBe("After.");
    synth.finish();
    ctl.next(); // "next" while being asked means skip
    expect(ctl.state.status).toBe(STATUS.ENDED);
  });

  it("follows a standing choice without asking", () => {
    ctl.setCodePolicy("skip");
    synth.finish();
    expect(synth.current.text).toBe("After.");
    ctl.previous(); // steps over the skipped code instead of bouncing back
    expect(synth.current.text).toBe("Intro.");
    ctl.setCodePolicy("read");
    synth.finish();
    expect(synth.current.text).toBe("say a=1");
  });

  it("reads code that was clicked, without asking", () => {
    ctl.playFrom(2);
    expect(synth.current.text).toBe("say b=2");
  });

  it("asks at the start of the block when arriving from below", () => {
    ctl.playFrom(3);
    ctl.previous();
    expect(ctl.state).toMatchObject({ status: STATUS.ASKING, index: 1 });
  });
});
