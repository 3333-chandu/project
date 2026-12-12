import { useState } from "react";
import { originalFileUrl } from "../api/client.js";
import { readingMinutes } from "../lib/text.js";
import ListenMode from "./listen/ListenMode.jsx";
import ModeTabs from "./ModeTabs.jsx";
import WatchMode from "./watch/WatchMode.jsx";
import ReadMode from "./reader/ReadMode.jsx";

/** Document header plus the selected consumption mode (Read / Listen / Watch). */
export default function DocumentViewer({ document, onProgress }) {
  const { content } = document;
  // Reopen in the mode used last time.
  const [mode, setMode] = useState(document.last_mode ?? "read");

  return (
    <article className="viewer">
      <header className="viewer-header">
        <div className="viewer-title">
          <h2>{document.title || document.filename}</h2>
          <p className="muted small">
            {document.filename} · {content.page_count} pages · {content.word_count.toLocaleString()} words
            {content.word_count > 0 && ` · ~${readingMinutes(content.word_count)} min read`}
            {content.author ? ` · ${content.author}` : ""}
          </p>
        </div>
        <ModeTabs mode={mode} onChange={setMode} />
        <a className="btn" href={originalFileUrl(document.id)} target="_blank" rel="noreferrer">
          Open original
        </a>
      </header>

      {mode === "read" && <ReadMode key={document.id} document={document} onProgress={onProgress} />}
      {mode === "listen" && <ListenMode key={document.id} document={document} onProgress={onProgress} />}
      {mode === "watch" && <WatchMode key={document.id} document={document} onProgress={onProgress} />}
    </article>
  );
}
