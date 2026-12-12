import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installFakeSpeech, removeFakeSpeech } from "../../test/fakeSpeech.js";
import { makeDocument } from "../../test/fixtures.js";
import ListenMode from "./ListenMode.jsx";

const VOICES = [
  { name: "Basic English", lang: "en-US", voiceURI: "basic", localService: true, default: true },
  { name: "Microsoft Aria Online (Natural) - English", lang: "en-US", voiceURI: "aria", localService: false },
  { name: "Deutsch", lang: "de-DE", voiceURI: "de", localService: true },
];

const speaking = (container) =>
  [...container.querySelectorAll("[aria-current='true']")].map((el) => el.textContent);

describe("ListenMode", () => {
  let synth;

  beforeEach(() => {
    synth = installFakeSpeech(VOICES);
  });

  afterEach(() => removeFakeSpeech());

  it("explains when the browser has no speech support", () => {
    removeFakeSpeech();
    render(<ListenMode document={makeDocument()} />);
    expect(screen.getByText(/isn't available in this browser/)).toBeTruthy();
  });

  it("explains when there is no text to read", () => {
    render(<ListenMode document={makeDocument({ pages: [{ number: 1, blocks: [] }] })} />);
    expect(screen.getByText("Nothing to read aloud")).toBeTruthy();
  });

  it("plays the original text in order and highlights the current paragraph", () => {
    const { container } = render(<ListenMode document={makeDocument()} />);
    expect(speaking(container)).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(synth.current.text).toBe("Introduction");
    expect(speaking(container)).toEqual(["Introduction"]);
    expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();

    act(() => synth.finish());
    expect(synth.current.text).toBe("The quick brown fox jumps over the lazy dog. A well-known sentence.");
    expect(speaking(container)).toEqual([synth.current.text]);
    expect(screen.getByText(/Part 2 of 4/)).toBeTruthy();

    act(() => synth.finish());
    act(() => synth.finish());
    act(() => synth.finish());
    expect(screen.getByText("Finished")).toBeTruthy();
    expect(screen.getByText(/~0 min left/)).toBeTruthy();
  });

  it("starts reading from a clicked paragraph", () => {
    const { container } = render(<ListenMode document={makeDocument()} />);
    fireEvent.click(container.querySelector('[data-page="3"] [data-block="1"]'));
    expect(synth.current.text).toBe("The fox rests.");
    expect(speaking(container)).toEqual(["The fox rests."]);
  });

  it("supports keyboard shortcuts", () => {
    render(<ListenMode document={makeDocument()} />);
    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByText("Reading aloud")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText(/Part 2 of 4/)).toBeTruthy();
    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByText("Paused")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText(/Part 1 of 4/)).toBeTruthy();
  });

  it("picks a natural voice in the user's language by default", () => {
    render(<ListenMode document={makeDocument()} />);
    expect(screen.getByRole("combobox", { name: "Voice" }).value).toBe("aria");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(synth.current.voice.voiceURI).toBe("aria");
  });

  it("changes voice and speed immediately and remembers them", () => {
    const { unmount } = render(<ListenMode document={makeDocument()} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    fireEvent.change(screen.getByRole("combobox", { name: "Voice" }), { target: { value: "basic" } });
    expect(synth.current.voice.voiceURI).toBe("basic");

    fireEvent.change(screen.getByRole("combobox", { name: "Speed" }), { target: { value: "1.5" } });
    expect(synth.current.rate).toBe(1.5);
    expect(screen.getByText("Reading aloud")).toBeTruthy();

    unmount();
    render(<ListenMode document={makeDocument()} />);
    expect(screen.getByRole("combobox", { name: "Voice" }).value).toBe("basic");
    expect(screen.getByRole("combobox", { name: "Speed" }).value).toBe("1.5");
  });

  it("seeks with the position slider", () => {
    render(<ListenMode document={makeDocument()} />);
    fireEvent.change(screen.getByRole("slider", { name: "Position in document" }), { target: { value: "3" } });
    expect(screen.getByText(/Page 3 · Part 4 of 4/)).toBeTruthy();
  });

  it("shows speech errors", () => {
    render(<ListenMode document={makeDocument()} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => synth.fail("network"));
    expect(screen.getByRole("alert").textContent).toMatch(/internet connection/);
    expect(screen.getByText("Paused")).toBeTruthy();
  });

  it("stops speaking when closed", () => {
    const { unmount } = render(<ListenMode document={makeDocument()} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const cancels = synth.cancelCount;
    unmount();
    expect(synth.cancelCount).toBeGreaterThan(cancels);
  });
});

describe("ListenMode word highlighting", () => {
  let synth;
  const word = (container) => container.querySelector("mark.speech-word")?.textContent ?? null;
  const sentence = (container) =>
    [...container.querySelectorAll(".speech-sentence, mark.speech-word")].map((el) => el.textContent).join("");

  beforeEach(() => {
    synth = installFakeSpeech(VOICES);
  });

  afterEach(() => {
    removeFakeSpeech();
    delete document.caretRangeFromPoint;
  });

  it("highlights the sentence being read and the spoken word, in sync with the voice", () => {
    const { container } = render(<ListenMode document={makeDocument()} />);
    fireEvent.click(container.querySelector('[data-page="3"] [data-block="1"]')); // "The fox rests."
    expect(sentence(container)).toBe("The fox rests.");
    expect(word(container)).toBeNull(); // nothing spoken yet

    act(() => synth.boundary(4, 3));
    expect(word(container)).toBe("fox");
    act(() => synth.boundary(8, 6));
    expect(word(container)).toBe("rests.");

    // The text itself is untouched by highlighting.
    expect(container.querySelector('[data-page="3"] [data-block="1"]').textContent).toBe("The fox rests.");
  });

  it("keeps the word highlighted while paused and clears it when stopped", () => {
    const { container } = render(<ListenMode document={makeDocument()} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => synth.boundary(0, 12));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(word(container)).toBe("Introduction");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(word(container)).toBeNull();
    expect(container.querySelector(".speech-sentence")).toBeNull();
  });

  it("can turn word highlighting off", () => {
    const { container } = render(<ListenMode document={makeDocument()} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByLabelText(/Highlight words/));
    act(() => synth.boundary(0, 12));
    expect(word(container)).toBeNull();
    expect(sentence(container)).toBe("Introduction");
  });

  it("starts reading from the clicked word", () => {
    const { container } = render(<ListenMode document={makeDocument()} />);
    const para = container.querySelector('[data-page="1"] [data-block="1"]');
    const textNode = para.firstChild;
    const at = textNode.textContent.indexOf("lazy") + 2; // click inside "lazy"
    document.caretRangeFromPoint = () => {
      const r = document.createRange();
      r.setStart(textNode, at);
      return r;
    };
    fireEvent.click(para, { clientX: 10, clientY: 10 });
    expect(synth.current.text).toBe("lazy dog. A well-known sentence.");
    // Highlights are reported in whole-paragraph coordinates.
    act(() => synth.boundary(0, 4));
    expect(word(container)).toBe("lazy");
  });

  it("does not start playback when the user is selecting text", () => {
    const { container } = render(<ListenMode document={makeDocument()} />);
    const para = container.querySelector('[data-page="1"] [data-block="1"]');
    const range = document.createRange();
    range.selectNodeContents(para);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    fireEvent.click(para);
    expect(synth.spoken).toHaveLength(0);
    window.getSelection().removeAllRanges();
  });
});
