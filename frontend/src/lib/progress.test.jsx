import { act, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeDocument } from "../test/fixtures.js";
import { buildWordIndex, percentAt, SAVE_DELAY_MS, useProgressSaver } from "./progress.js";
import { timeAgo } from "./time.js";
import DocumentList from "../components/DocumentList.jsx";

describe("percentAt", () => {
  const index = buildWordIndex(makeDocument().content.pages);
  // Blocks: "Introduction"(1) | 13 words | "Conclusion"(1) | 3 words  => 18 total
  it("measures words before a position", () => {
    expect(index.total).toBe(18);
    expect(percentAt(index, 1, 0)).toBe(0);
    expect(percentAt(index, 1, 1)).toBe(5.6); // 1/18
    expect(percentAt(index, 3, 1)).toBe(83.3); // 15/18
    expect(percentAt(index, 3, 1, 1)).toBe(100);
  });
  it("handles unknown positions and empty documents", () => {
    expect(percentAt(index, 9, 9)).toBe(0);
    expect(percentAt(buildWordIndex([]), 1, 0)).toBe(0);
  });
});

describe("timeAgo", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  it("formats relative times", () => {
    expect(timeAgo("2026-12-11T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-12-11T11:55:00Z", now)).toMatch(/5 minutes ago/);
    expect(timeAgo("2026-12-10T12:00:00Z", now)).toMatch(/yesterday|1 day ago/);
  });
});

describe("useProgressSaver", () => {
  let calls;
  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
    global.fetch = vi.fn((url, opts) => {
      calls.push({ url, ...opts, body: JSON.parse(opts.body) });
      return Promise.resolve(new Response(JSON.stringify({ mode: "read", ...JSON.parse(opts.body), updated_at: "x" }), { status: 200 }));
    });
  });
  afterEach(() => vi.useRealTimers());

  it("debounces saves and sends only the latest position", async () => {
    const onSaved = vi.fn();
    const { result } = renderHook(() => useProgressSaver("doc1", "read", onSaved));
    act(() => {
      result.current.save({ page: 1, percent: 1 });
      result.current.save({ page: 2, percent: 2 });
    });
    expect(calls).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "/api/documents/doc1/progress/read", method: "PUT", body: { page: 2, percent: 2 } });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }));
  });

  it("does not resend an unchanged position", async () => {
    const { result } = renderHook(() => useProgressSaver("doc1", "read"));
    act(() => result.current.save({ page: 2 }));
    await act(() => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10));
    act(() => result.current.save({ page: 2 }));
    await act(() => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10));
    expect(calls).toHaveLength(1);
  });

  it("flushes immediately on request, and with keepalive when closed", async () => {
    const { result, unmount } = renderHook(() => useProgressSaver("doc1", "listen"));
    act(() => {
      result.current.save({ page: 1 });
      result.current.flush();
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].keepalive).toBe(false);

    act(() => result.current.save({ page: 3 }));
    unmount();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ keepalive: true, body: { page: 3 } });
  });

  it("flushes when the page is being closed", () => {
    const { result } = renderHook(() => useProgressSaver("doc1", "read"));
    act(() => result.current.save({ page: 4 }));
    window.dispatchEvent(new Event("pagehide"));
    expect(calls).toHaveLength(1);
    expect(calls[0].keepalive).toBe(true);
  });
});

describe("DocumentList progress", () => {
  it("shows progress for read documents and 'Not started' otherwise", () => {
    const docs = [
      { id: "a", filename: "a.pdf", page_count: 2, word_count: 10, progress_percent: 42.4, last_mode: "listen", last_read_at: new Date().toISOString() },
      { id: "b", filename: "b.pdf", page_count: 1, word_count: 5, progress_percent: null },
    ];
    const { getByText, getByRole } = render(<DocumentList documents={docs} onSelect={() => {}} onDelete={() => {}} />);
    expect(getByText(/42% · Listened just now/)).toBeTruthy();
    expect(getByRole("progressbar", { name: "42% complete" })).toBeTruthy();
    expect(getByText("Not started")).toBeTruthy();
  });
});
