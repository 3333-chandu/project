import { useRef, useState } from "react";
import { ACCEPTED_TYPES, MAX_UPLOAD_MB } from "../api/client.js";

/** Client-side checks mirror the server's so users get instant feedback. */
function validate(file) {
  const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!ACCEPTED_TYPES.includes(ext)) return `Only ${ACCEPTED_TYPES.join(", ")} files are supported.`;
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return `Files must be under ${MAX_UPLOAD_MB} MB.`;
  return null;
}

export default function UploadDropzone({ onUpload, busy }) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState(null);

  async function handleFile(file) {
    if (!file || busy) return;
    const problem = validate(file);
    setError(problem);
    if (problem) return;
    try {
      await onUpload(file);
    } catch (err) {
      setError(err.message);
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div>
      <div
        className={`dropzone${dragging ? " dragging" : ""}${busy ? " busy" : ""}`}
        role="button"
        tabIndex={0}
        aria-label="Upload a PDF"
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFile(e.dataTransfer.files?.[0]);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_TYPES.join(",")}
          hidden
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
        {busy ? (
          <p>Uploading and extracting text…</p>
        ) : (
          <>
            <p className="dropzone-title">Drop a PDF here or click to choose</p>
            <p className="muted">Up to {MAX_UPLOAD_MB} MB · DOCX support coming soon</p>
          </>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
