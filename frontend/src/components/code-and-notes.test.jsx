import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPlaylist } from "../lib/speech/segments.js";
import { installFakeSpeech, removeFakeSpeech } from "../test/fakeSpeech.js";
import { makeDocument } from "../test/fixtures.js";
import ListenMode from "./listen/ListenMode.jsx";
import ReadMode from "./reader/ReadMode.jsx";
import VideoForm from "./watch/VideoForm.jsx";

const CODE = "for x in y:\n    total += x\n\nprint(total)";
const block = (index, role, text) => ({ index, role, text, bbox: [0, 0, 1, 1], font_size: 11 });
const DOC = makeDocument({
  page_count: 2,
  pages: [
    { number: 1, width: 1, height: 1, blocks: [block(0, "paragraph", "Intro."), block(1, "code", CODE), block(2, "note", "Note: keep\nthis.")] },
    { number: 2, width: 1, height: 1, blocks: [block(0, "paragraph", "No code here.")] },
  ],
});

beforeEach(() => {
  global.fetch = vi.fn(() => Promise.reject(new TypeError("offline")));
});

it("shows code with its layout and notes as notes", () => {
  const { container } = render(<ReadMode document={DOC} />);
  expect(container.querySelector("pre.block-code").textContent).toBe(CODE);
  expect(container.querySelector("aside.block-note").textContent).toBe("Note: keep this.");
});

it("turns each line of code into its own spoken part", () => {
  const parts = buildPlaylist(DOC.content.pages).filter((s) => s.role === "code");
  expect(parts.map((s) => s.spoken)).toEqual(["for x in y", "total plus equals x", "print, total"]);
  for (const s of parts) expect(CODE.slice(s.start, s.end)).toBe(s.text);
});

describe("Listen Mode", () => {
  let synth;
  beforeEach(() => {
    synth = installFakeSpeech([{ name: "B", lang: "en-US", voiceURI: "b" }]);
  });
  afterEach(() => removeFakeSpeech());

  it("asks about code, and can remember the answer", () => {
    const { container } = render(<ListenMode document={DOC} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => synth.finish());
    expect(screen.getByRole("alertdialog").textContent).toMatch(/3 lines/);
    expect(container.querySelector(".block-code.speaking")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Do this every time"));
    fireEvent.click(screen.getByRole("button", { name: "Skip it" }));
    expect(synth.current.text).toBe("Note: keep this.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Code" }).value).toBe("skip");
  });

  it("reads the code when asked to", () => {
    render(<ListenMode document={DOC} />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => synth.finish());
    fireEvent.click(screen.getByRole("button", { name: "Read it" }));
    expect(synth.current.text).toBe("for x in y");
  });
});

it("asks about code before making a video, only if the pages have some", () => {
  const onSubmit = vi.fn();
  render(<VideoForm content={DOC.content} voices={[]} onSubmit={onSubmit} />);
  const button = screen.getByRole("button", { name: "Generate video" });
  expect(button.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Read it, line by line/));
  fireEvent.click(button);
  expect(onSubmit.mock.calls[0][0].read_code).toBe(true);

  fireEvent.change(screen.getByLabelText("First page"), { target: { value: "2" } });
  expect(screen.queryByText(/contain code/)).toBeNull();
  fireEvent.click(button);
  expect(onSubmit.mock.calls[1][0].read_code).toBe(false);
});
