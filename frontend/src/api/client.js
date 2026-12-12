// Thin wrapper around the ReadLess AI REST API.
// VITE_API_BASE lets a deployed frontend point at a backend on another origin.
const API_BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");

export const MAX_UPLOAD_MB = 25;
export const ACCEPTED_TYPES = [".pdf"];

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// FastAPI returns {detail: "message"} for our own errors and {detail: [{msg, loc}]}
// for request validation errors.
function errorMessage(body, status) {
  const detail = body?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail.map((d) => `${(d.loc ?? []).filter((x) => x !== "body").join(".")}: ${d.msg}`).join("; ");
  }
  return `Request failed (${status})`;
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, options);
  } catch {
    throw new ApiError("Cannot reach the server. Is the backend running?", 0);
  }
  if (res.status === 204) return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(errorMessage(body, res.status), res.status);
  return body;
}

export function uploadDocument(file) {
  const form = new FormData();
  form.append("file", file);
  return request("/api/documents", { method: "POST", body: form });
}

export const listDocuments = () => request("/api/documents");
export const getDocument = (id) => request(`/api/documents/${encodeURIComponent(id)}`);
export const deleteDocument = (id) =>
  request(`/api/documents/${encodeURIComponent(id)}`, { method: "DELETE" });
export const originalFileUrl = (id) => `${API_BASE}/api/documents/${encodeURIComponent(id)}/file`;

// --- Watch Mode (videos) ---
const videosPath = (docId) => `/api/documents/${encodeURIComponent(docId)}/videos`;
const videoPath = (docId, jobId) => `${videosPath(docId)}/${encodeURIComponent(jobId)}`;

export const listTtsVoices = () => request("/api/tts/voices");
export const listVideos = (docId) => request(videosPath(docId));
export const getVideo = (docId, jobId) => request(videoPath(docId, jobId));
export const deleteVideo = (docId, jobId) => request(videoPath(docId, jobId), { method: "DELETE" });
export const createVideo = (docId, options) =>
  request(videosPath(docId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
export const videoFileUrl = (docId, jobId) => `${API_BASE}${videoPath(docId, jobId)}/video.mp4`;
export const captionsUrl = (docId, jobId) => `${API_BASE}${videoPath(docId, jobId)}/captions.vtt`;

// --- Reading progress ---
const progressPath = (docId) => `/api/documents/${encodeURIComponent(docId)}/progress`;

export const getProgress = (docId) => request(progressPath(docId));
export const resetProgress = (docId) => request(progressPath(docId), { method: "DELETE" });
/** `keepalive` lets the request finish even while the page is being closed. */
export const saveProgress = (docId, mode, position, { keepalive = false } = {}) =>
  request(`${progressPath(docId)}/${mode}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(position),
    keepalive,
  });
