import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeDocument } from "../../test/fixtures.js";
import { formatDuration, wordsInRange } from "./format.js";
import WatchMode, { POLL_MS } from "./WatchMode.jsx";

const DOC = makeDocument();
const base = `/api/documents/${DOC.id}/videos`;

function job(overrides = {}) {
  return {
    id: "1".repeat(32), document_id: DOC.id, status: "completed", stage: "Done", progress: 1,
    start_page: 1, end_page: 3, voice: null, rate: 1, include_figures: true,
    created_at: "2026-12-11T10:00:00Z", updated_at: "2026-12-11T10:01:00Z", error: null,
    duration_seconds: 75, slide_count: 4, sentence_count: 4, figure_count: 0, warnings: [],
    ...overrides,
  };
}

/** Minimal fake of the backend's video endpoints. */
function fakeServer({ jobs = [], voices = [{ id: "v1", name: "Hazel", languages: ["en-GB"] }] } = {}) {
  const server = { jobs: [...jobs], requests: [], createStatus: 202, createError: null };
  const json = (status, body) => Promise.resolve(new Response(body == null ? null : JSON.stringify(body), { status }));
  global.fetch = vi.fn((url, opts = {}) => {
    const method = opts.method ?? "GET";
    server.requests.push({ url, method, body: opts.body ? JSON.parse(opts.body) : undefined });
    if (url === "/api/tts/voices") return json(200, voices);
    if (url === base && method === "GET") return json(200, server.jobs);
    if (url === base && method === "POST") {
      if (server.createError) return json(server.createStatus, { detail: server.createError });
      const created = job({ id: "2".repeat(32), status: "queued", stage: "Waiting to start", progress: 0, ...JSON.parse(opts.body) });
      server.jobs = [created, ...server.jobs];
      return json(202, created);
    }
    const m = url.match(/videos\/(\w+)$/);
    if (m && method === "DELETE") {
      server.jobs = server.jobs.filter((j) => j.id !== m[1]);
      return json(204, null);
    }
    return json(404, { detail: "Not found" });
  });
  return server;
}

describe("format helpers", () => {
  it("formats durations", () => {
    expect(formatDuration(75)).toBe("1:15");
    expect(formatDuration(3725)).toBe("1:02:05");
    expect(formatDuration(null)).toBe("–");
  });
  it("counts words in a page range", () => {
    expect(wordsInRange(DOC.content.pages, 3, 3)).toBe(4); // "Conclusion" + "The fox rests."
  });
});

describe("WatchMode", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("generates a video and shows progress until it is ready to play", async () => {
    const server = fakeServer();
    const { container } = render(<WatchMode document={DOC} />);

    expect(await screen.findByText("Create a narrated video")).toBeTruthy();
    expect(screen.getByText(/18 words · about/)).toBeTruthy();
    await screen.findByRole("option", { name: "Hazel" });

    fireEvent.change(screen.getByLabelText("Narrator"), { target: { value: "v1" } });
    fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "1.25" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate video" }));

    await screen.findByText(/Generating video · Pages 1–3/);
    const post = server.requests.find((r) => r.method === "POST");
    expect(post.body).toEqual({ start_page: 1, end_page: 3, voice: "v1", rate: 1.25, include_figures: true, read_code: false });

    // The server reports progress...
    server.jobs[0] = { ...server.jobs[0], status: "running", stage: "Encoding video", progress: 0.7 };
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS + 10));
    expect(await screen.findByText("Encoding video · 70%")).toBeTruthy();

    // ...and finishes: the new video is selected and playable with captions.
    server.jobs[0] = { ...server.jobs[0], status: "completed", progress: 1, duration_seconds: 75, slide_count: 4 };
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS + 10));
    await waitFor(() => expect(container.querySelector("video")).toBeTruthy());
    const id = "2".repeat(32);
    expect(container.querySelector("video").getAttribute("src")).toBe(`${base}/${id}/video.mp4`);
    const track = container.querySelector("track");
    expect(track.getAttribute("kind")).toBe("captions");
    expect(track.getAttribute("src")).toBe(`${base}/${id}/captions.vtt`);
    expect(screen.getByText(/1:15 · 4 slides · Hazel · 1.25×/)).toBeTruthy();
  });

  it("shows existing videos and lets you switch between them", async () => {
    fakeServer({ jobs: [job(), job({ id: "3".repeat(32), start_page: 2, end_page: 2, duration_seconds: 20 })] });
    const { container } = render(<WatchMode document={DOC} />);
    await waitFor(() => expect(container.querySelector("video")).toBeTruthy());
    expect(container.querySelector("video").getAttribute("src")).toContain("1".repeat(32));
    expect(screen.queryByText("Create a narrated video")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Page 2/ }));
    expect(container.querySelector("video").getAttribute("src")).toContain("3".repeat(32));
  });

  it("validates the page range before submitting", async () => {
    const server = fakeServer();
    render(<WatchMode document={DOC} />);
    await screen.findByText("Create a narrated video");
    fireEvent.change(screen.getByLabelText("First page"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Last page"), { target: { value: "2" } });
    expect(screen.getByRole("alert").textContent).toMatch(/must not be before/);
    expect(screen.getByRole("button", { name: "Generate video" }).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Last page"), { target: { value: "9" } });
    expect(screen.getByRole("alert").textContent).toMatch(/between 1 and 3/);
    expect(server.requests.some((r) => r.method === "POST")).toBe(false);
  });

  it("shows server errors", async () => {
    const server = fakeServer();
    server.createStatus = 409;
    server.createError = "A video for this document is already being generated.";
    render(<WatchMode document={DOC} />);
    fireEvent.click(await screen.findByRole("button", { name: "Generate video" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already being generated/);
  });

  it("explains failures and offers to try again with the same options", async () => {
    const server = fakeServer({ jobs: [job({ status: "failed", error: "The selected pages have no text to narrate.", start_page: 2, end_page: 2 })] });
    render(<WatchMode document={DOC} />);
    expect(await screen.findByText("The selected pages have no text to narrate.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByLabelText("First page").value).toBe("2");
    expect(screen.getByLabelText("Last page").value).toBe("2");

    fireEvent.change(screen.getByLabelText("Last page"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate video" }));
    await screen.findByText(/Generating video/);
    // The failed attempt is replaced by the new one.
    await waitFor(() => expect(server.requests.some((r) => r.method === "DELETE")).toBe(true));
  });

  it("cancels a video that is being generated", async () => {
    const server = fakeServer({ jobs: [job({ status: "running", stage: "Generating narration", progress: 0.3 })] });
    render(<WatchMode document={DOC} />);
    await screen.findByText("Generating narration · 30%");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(server.requests.some((r) => r.method === "DELETE")).toBe(true));
    await waitFor(() => expect(screen.queryByText(/Generating video/)).toBeNull());
  });
});
