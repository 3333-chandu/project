import { timeAgo } from "../lib/time.js";

const MODE_VERB = { read: "Read", listen: "Listened", watch: "Watched" };

function Progress({ doc }) {
  if (doc.progress_percent == null) return <span className="muted small">Not started</span>;
  const pct = Math.round(doc.progress_percent);
  return (
    <>
      <span className="doc-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
        aria-label={`${pct}% complete`}>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="muted small">
        {pct}% · {MODE_VERB[doc.last_mode] ?? "Opened"} {timeAgo(doc.last_read_at)}
      </span>
    </>
  );
}

export default function DocumentList({ documents, selectedId, onSelect, onDelete }) {
  if (!documents.length) return <p className="muted">No documents yet.</p>;

  return (
    <ul className="doc-list">
      {documents.map((doc) => (
        <li key={doc.id} className={doc.id === selectedId ? "selected" : ""}>
          <button className="doc-item" onClick={() => onSelect(doc.id)}>
            <span className="doc-name">{doc.title || doc.filename}</span>
            <span className="muted small">
              {doc.page_count} pages · {doc.word_count.toLocaleString()} words
            </span>
            <Progress doc={doc} />
          </button>
          <button
            className="icon-btn"
            title={`Delete ${doc.filename}`}
            aria-label={`Delete ${doc.filename}`}
            onClick={() => onDelete(doc)}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
