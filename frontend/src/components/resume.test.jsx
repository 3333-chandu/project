// Restoring reading progress in each mode.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeSpeech, removeFakeSpeech } from "../test/fakeSpeech.js";
import { makeDocument } from "../test/fixtures.js";
import ListenMode from "./listen/ListenMode.jsx";
import ReadMode from "./reader/ReadMode.jsx";
import WatchMode from "./watch/WatchMode.jsx";

const DOC = makeDocument();
const JOB_ID = "1".repeat(32);

/** Fake API: returns `modes` as saved progress and records PUTs. */
function fakeApi(modes = {}, jobs = []) {
  const puts = [];
  global.fetch = vi.fn((url, opts = {}) => {
    const reply = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (url.endsWith("/progress") && (opts.method ?? "GET") === "GET") {
      return reply({ document_id: DOC.id, last_mode: null, modes });
    }
    if (opts.method === "PUT") {
      const body = JSON.parse(opts.body);
      puts.push({ url, body });
      return reply({ mode: url.split("/").pop(), updated_at: "2026-12-11T00:00:00Z", ...body });
    }
    if (url.endsWith("/videos")) return reply(jobs);
    if (url === "/api/tts/voices") return reply([]);
    return reply({ detail: "nope" }, 404);
  });
  return puts;
}

const saved = (mode, extra) => ({ [mode]: { mode, updated_at: "2026-12-11T00:00:00Z", percent: 80, ...extra } });

describe("Read Mode resume", () => {
  it("scrolls to the saved block and offers to start over", async () => {
    fakeApi(saved("read", { page: 3, block: 1 }));
    const { container } = render(<ReadMode document={DOC} />);
    expect(await screen.findByText(/Continuing where you left off: page 3 \(80%\)/)).toBeTruthy();
    const target = container.querySelector('[data-page="3"] [data-block="1"]');
    expect(Element.prototype.scrollIntoView.mock.contexts).toContain(target);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Current page" }).value).toBe("3"));

    fireEvent.click(screen.getByRole("button", { name: "Start from the beginning" }));
    expect(screen.getByRole("textbox", { name: "Current page" }).value).toBe("1");
    expect(screen.queryByText(/Continuing where you left off/)).toBeNull();
  });

  it("saves the start position when starting over", async () => {
    const puts = fakeApi(saved("read", { page: 3, block: 1 }));
    const { unmount } = render(<ReadMode document={DOC} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start from the beginning" }));
    unmount(); // closing the view flushes the pending save
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ url: expect.stringMatching(/progress\/read$/), body: { page: 1, block: 0, percent: 0 } });
  });

  it("does not show a notice for a document read from the start", async () => {
    fakeApi(saved("read", { page: 1, block: 0, percent: 0 }));
    render(<ReadMode document={DOC} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(screen.queryByText(/Continuing/)).toBeNull();
  });
});

describe("Listen Mode resume", () => {
  let synth;
  beforeEach(() => {
    synth = installFakeSpeech([]);
  });
  afterEach(() => removeFakeSpeech());

  it("continues from the saved word when play is pressed", async () => {
    const text = "The quick brown fox jumps over the lazy dog. A well-known sentence.";
    fakeApi(saved("listen", { page: 1, block: 1, char_offset: text.indexOf("lazy") }));
    render(<ListenMode document={DOC} />);
    expect(await screen.findByText(/Ready to continue from page 1/)).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(synth.current.text).toBe("lazy dog. A well-known sentence.");
  });

  it("saves the position when paused", async () => {
    const puts = fakeApi();
    render(<ListenMode document={DOC} />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await act(async () => {}); // let the restore step finish
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => synth.finish()); // -> paragraph on page 1
    act(() => synth.boundary(4, 5)); // "quick"
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(puts.length).toBeGreaterThan(0));
    const last = puts.at(-1);
    expect(last.url).toMatch(/progress\/listen$/);
    expect(last.body).toMatchObject({ page: 1, block: 1, char_offset: 4 });
    expect(last.body.percent).toBeGreaterThan(5);
  });
});

describe("Watch Mode resume", () => {
  it("resumes the last watched video at the saved time", async () => {
    const job = {
      id: JOB_ID, document_id: DOC.id, status: "completed", stage: "Done", progress: 1, start_page: 1, end_page: 3,
      voice: null, rate: 1, include_figures: true, created_at: "2026-12-11T10:00:00Z", updated_at: "2026-12-11T10:00:00Z",
      duration_seconds: 120, slide_count: 4, warnings: [],
    };
    fakeApi(saved("watch", { video_job_id: JOB_ID, video_time: 42.5, percent: 35 }), [job]);
    const { container } = render(<WatchMode document={DOC} />);
    await waitFor(() => expect(container.querySelector("video")).toBeTruthy());
    const video = container.querySelector("video");
    Object.defineProperty(video, "duration", { value: 120, configurable: true });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(42.5);
    expect(screen.getByText("Continuing from 0:43.")).toBeTruthy();
  });
});
