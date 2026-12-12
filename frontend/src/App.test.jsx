// App-level integration tests: library, upload, selection, modes, deletion, URL state.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.jsx";
import { makeDocument } from "./test/fixtures.js";

const DOC = makeDocument();
const SUMMARY = (() => {
  const { content: _content, ...rest } = DOC;
  return { ...rest, progress_percent: null, last_mode: null, last_read_at: null };
})();

function fakeBackend({ docs = [SUMMARY], uploadResult = { ...DOC }, failList = false } = {}) {
  const state = { docs: [...docs], requests: [] };
  const reply = (body, status = 200) =>
    Promise.resolve(new Response(body == null ? null : JSON.stringify(body), { status }));
  global.fetch = vi.fn((url, opts = {}) => {
    const method = opts.method ?? "GET";
    state.requests.push({ url, method });
    if (failList && url === "/api/documents") return Promise.reject(new TypeError("Failed to fetch"));
    if (url === "/api/documents" && method === "GET") return reply(state.docs);
    if (url === "/api/documents" && method === "POST") {
      if (uploadResult.detail) return reply(uploadResult, 422);
      state.docs = [SUMMARY, ...state.docs.filter((d) => d.id !== SUMMARY.id)];
      return reply(uploadResult, 201);
    }
    const doc = url.match(/^\/api\/documents\/(\w+)$/);
    if (doc && method === "GET") return doc[1] === DOC.id ? reply(DOC) : reply({ detail: "Document not found." }, 404);
    if (doc && method === "DELETE") {
      state.docs = state.docs.filter((d) => d.id !== doc[1]);
      return reply(null, 204);
    }
    if (url.endsWith("/progress")) return reply({ document_id: DOC.id, last_mode: null, modes: {} });
    if (url.endsWith("/videos")) return reply([]);
    if (url === "/api/tts/voices") return reply([]);
    return reply({ detail: "not found" }, 404);
  });
  return state;
}

const pdfFile = () => new File(["%PDF-1.7 test"], "guide.pdf", { type: "application/pdf" });
const dropzone = () => screen.getByRole("button", { name: "Upload a PDF" });
const drop = (file) => fireEvent.drop(dropzone(), { dataTransfer: { files: [file] } });

describe("App", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the library and an empty state", async () => {
    fakeBackend();
    render(<App />);
    expect(await screen.findByRole("button", { name: /Guide/ })).toBeTruthy();
    expect(screen.getByText("Upload a PDF to get started")).toBeTruthy();
  });

  it("uploads a PDF and opens it in Read mode", async () => {
    const backend = fakeBackend({ docs: [] });
    render(<App />);
    expect(await screen.findByText("No documents yet.")).toBeTruthy();
    drop(pdfFile());
    expect(await screen.findByRole("heading", { name: "Guide", level: 2 })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Read" }).getAttribute("aria-selected")).toBe("true");
    expect(window.location.search).toBe(`?doc=${DOC.id}`);
    expect(backend.requests.some((r) => r.method === "POST")).toBe(true);
    await screen.findByRole("button", { name: /Guide/ }); // list refreshed
  });

  it("rejects unsupported files before uploading", async () => {
    const backend = fakeBackend();
    render(<App />);
    await screen.findByRole("button", { name: /Guide/ });
    drop(new File(["hi"], "notes.txt", { type: "text/plain" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Only .pdf files are supported/);
    drop(new File([], "empty.pdf", { type: "application/pdf" }));
    expect(screen.getByRole("alert").textContent).toMatch(/empty/);
    expect(backend.requests.some((r) => r.method === "POST")).toBe(false);
  });

  it("shows the server's reason when an upload is refused", async () => {
    fakeBackend({ uploadResult: { detail: "This PDF is password-protected. Please upload an unlocked copy." } });
    render(<App />);
    await screen.findByRole("button", { name: /Guide/ });
    drop(pdfFile());
    expect((await screen.findByRole("alert")).textContent).toMatch(/password-protected/);
  });

  it("opens documents from the library and switches modes", async () => {
    fakeBackend();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Guide/ }));
    await screen.findByRole("heading", { name: "Guide", level: 2 });
    fireEvent.click(screen.getByRole("tab", { name: "Watch" }));
    expect(screen.getByRole("tab", { name: "Watch" }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByText("Create a narrated video")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Read" }));
    expect(screen.getByRole("searchbox", { name: "Search in document" })).toBeTruthy();
  });

  it("reopens the document named in the URL, and handles one that was deleted", async () => {
    fakeBackend();
    window.history.replaceState(null, "", `/?doc=${DOC.id}`);
    const { unmount } = render(<App />);
    expect(await screen.findByRole("heading", { name: "Guide", level: 2 })).toBeTruthy();
    unmount();

    window.history.replaceState(null, "", `/?doc=${"f".repeat(32)}`);
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toBe("That document no longer exists.");
    expect(window.location.search).toBe("");
  });

  it("deletes a document after confirmation", async () => {
    fakeBackend();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Guide/ }));
    await screen.findByRole("heading", { name: "Guide", level: 2 });
    const library = document.querySelector(".doc-list"); // the Contents panel is also a list
    fireEvent.click(within(library).getByRole("button", { name: "Delete guide.pdf" }));
    expect(window.confirm).toHaveBeenCalled();
    expect(await screen.findByText("No documents yet.")).toBeTruthy();
    expect(screen.getByText("Upload a PDF to get started")).toBeTruthy();
  });

  it("keeps the document when deletion is not confirmed", async () => {
    const backend = fakeBackend();
    window.confirm.mockReturnValue(false);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete guide.pdf" }));
    expect(backend.requests.some((r) => r.method === "DELETE")).toBe(false);
  });

  it("explains when the backend cannot be reached", async () => {
    fakeBackend({ failList: true });
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Cannot reach the server/);
  });
});

describe("Library progress updates", () => {
  it("reflects saved progress without reloading the list", async () => {
    fakeBackend();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Guide/ }));
    await screen.findByRole("heading", { name: "Guide", level: 2 });
    // Saving progress (simulated through the API layer) updates the sidebar entry.
    const put = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ mode: "read", percent: 50, page: 2, updated_at: new Date().toISOString() }))),
    );
    const original = global.fetch;
    global.fetch = vi.fn((url, opts) => (opts?.method === "PUT" ? put(url, opts) : original(url, opts)));
    const scroller = document.querySelector(".reader-scroll");
    fireEvent.scroll(scroller);
    await waitFor(() => expect(put).toHaveBeenCalled(), { timeout: 3000 });
    expect(await screen.findByText(/50% · Read just now/)).toBeTruthy();
  });
});
