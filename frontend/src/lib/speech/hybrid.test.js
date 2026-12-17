import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeSpeech, removeFakeSpeech } from "../../test/fakeSpeech.js";
import { speakableCode } from "./code.js";
import { HybridSynth, Utterance, wordTimes } from "./hybrid.js";

const NATURAL = { name: "Natural Voice 1", lang: "en-US", voiceURI: "natural:listen:12", natural: true };
const flush = () => vi.advanceTimersByTimeAsync(0);

class FakeAudio {
  static made = [];
  constructor(url) {
    Object.assign(this, { url, duration: 10, currentTime: 0, readyState: 1, paused: true, playbackRate: 1 });
    FakeAudio.made.push(this);
  }
  play() {
    this.paused = false;
    return FakeAudio.playError ? Promise.reject(FakeAudio.playError) : Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  addEventListener() {}
}

function speak(synth, text, extra = {}) {
  const u = Object.assign(new Utterance(text), { voice: NATURAL, events: [], ...extra });
  for (const name of ["start", "boundary", "end", "error"]) u[`on${name}`] = (e) => u.events.push([name, e]);
  synth.speak(u);
  return u;
}

describe("wordTimes", () => {
  it("covers every word in order, with time for pauses", () => {
    const times = wordTimes("One, two. Three four");
    expect(times.map((t) => t.start)).toEqual([0, 5, 10, 16]);
    expect(times[0].time).toBe(0);
    for (let i = 1; i < times.length; i++) expect(times[i].time).toBeGreaterThan(times[i - 1].time);
    expect(times[2].time - times[1].time).toBeGreaterThan(times[1].time - times[0].time); // full stop > comma
    expect(times.at(-1).time).toBeLessThan(1);
  });
});

describe("HybridSynth", () => {
  let native;
  let synth;
  beforeEach(() => {
    vi.useFakeTimers();
    native = installFakeSpeech([{ name: "Browser", lang: "en-US", voiceURI: "b" }]);
    FakeAudio.made = [];
    FakeAudio.playError = null;
    vi.stubGlobal("Audio", FakeAudio);
    URL.createObjectURL = vi.fn(() => `blob:${URL.createObjectURL.mock.calls.length}`);
    URL.revokeObjectURL = vi.fn();
    global.fetch = vi.fn((url) =>
      Promise.resolve(
        url.endsWith("listen-voices")
          ? new Response(JSON.stringify([{ id: NATURAL.voiceURI, name: NATURAL.name, languages: ["en-US"] }]))
          : new Response("RIFF", { status: 200 }),
      ),
    );
    synth = new HybridSynth();
  });
  afterEach(() => {
    synth.cancel();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    removeFakeSpeech();
  });

  it("lists natural voices first and announces them when they arrive", async () => {
    const changed = vi.fn();
    synth.addEventListener("voiceschanged", changed);
    expect(synth.getVoices().map((v) => v.name)).toEqual(["Browser"]);
    await synth.loadNaturalVoices();
    expect(changed).toHaveBeenCalled();
    expect(synth.getVoices().map((v) => v.name)).toEqual(["Natural Voice 1", "Browser"]);
  });

  it("keeps browser voices when the server has none", async () => {
    global.fetch = vi.fn(() => Promise.reject(new TypeError("offline")));
    await synth.loadNaturalVoices();
    expect(synth.getVoices()).toHaveLength(1);
    speak(synth, "Hi", { voice: synth.getVoices()[0] });
    expect(native.current.text).toBe("Hi");
  });

  it("plays a clip and reports words from the audio clock, then ends", async () => {
    const u = speak(synth, "Hello brave world");
    await flush();
    const [audio] = FakeAudio.made;
    expect(u.events.map((e) => e[0])).toContain("start");
    audio.currentTime = 9.9;
    await vi.advanceTimersByTimeAsync(50);
    const last = u.events.filter((e) => e[0] === "boundary").at(-1)[1];
    expect(last).toMatchObject({ charIndex: 12, charLength: 5, estimated: true });
    audio.onended();
    await vi.advanceTimersByTimeAsync(300);
    expect(u.events.at(-1)[0]).toBe("end");
  });

  it("resumes the same clip from the right word without asking the server again", async () => {
    speak(synth, "Hello brave world", { passage: "Hello brave world", offset: 0 });
    await flush();
    synth.cancel();
    const u = speak(synth, "brave world", { passage: "Hello brave world", offset: 6 });
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const audio = FakeAudio.made[1];
    expect(audio.currentTime).toBeGreaterThan(2);
    await vi.advanceTimersByTimeAsync(50);
    expect(u.events.find((e) => e[0] === "boundary")[1]).toMatchObject({ charIndex: 0, charLength: 5 });
  });

  it("stays silent if cancelled while the clip is still loading", async () => {
    const u = speak(synth, "Too late");
    synth.cancel();
    await flush();
    expect(FakeAudio.made).toHaveLength(0);
    expect(u.events).toEqual([]);
  });

  it("fetches ahead once, and reports failures", async () => {
    synth.prefetch("Next part", NATURAL);
    synth.prefetch("Next part", NATURAL);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    global.fetch = vi.fn(() => Promise.resolve(new Response("{}", { status: 503 })));
    const u = speak(synth, "Broken");
    await flush();
    expect(global.fetch).toHaveBeenCalledTimes(2); // tried twice
    expect(u.events).toEqual([["error", { error: "natural-voice" }]]);
  });

  it("recovers when the first request fails", async () => {
    const ok = global.fetch;
    global.fetch = vi.fn().mockRejectedValueOnce(new TypeError("reset")).mockImplementation(ok);
    const u = speak(synth, "Second time lucky");
    await flush();
    expect(u.events[0][0]).toBe("start");
  });

  it("says when the browser blocks sound", async () => {
    FakeAudio.playError = Object.assign(new Error("no"), { name: "NotAllowedError" });
    const u = speak(synth, "Blocked");
    await flush();
    expect(u.events.at(-1)).toEqual(["error", { error: "not-allowed" }]);
  });
});

describe("speakableCode", () => {
  // The same cases as backend/tests/test_natural_voice.py, so both say code alike.
  it.each([
    ["if x >= 10 && y != 3 {", "if x greater than or equal to 10 and y not equals 3"],
    ["# add them up", "comment, add them up"],
    ["user.first_name = 'Ada'", "user dot first name equals 'Ada'"],
    ["    total += item", "total plus equals item"],
    ["}", ""],
  ])("%s", (line, spoken) => expect(speakableCode(line)).toBe(spoken));
});
