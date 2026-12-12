import { useEffect, useRef, useState } from "react";
import { MIN_QUERY_LENGTH } from "../../lib/text.js";

function PageJump({ currentPage, pageCount, onNavigate }) {
  const [draft, setDraft] = useState(String(currentPage));
  const editing = useRef(false);

  // Follow scrolling, but don't overwrite what the user is typing.
  useEffect(() => {
    if (!editing.current) setDraft(String(currentPage));
  }, [currentPage]);

  function commit() {
    editing.current = false;
    const n = Number.parseInt(draft, 10);
    if (Number.isInteger(n)) onNavigate(Math.min(pageCount, Math.max(1, n)));
    else setDraft(String(currentPage));
  }

  return (
    <div className="page-jump">
      <button className="tool-btn" onClick={() => onNavigate(currentPage - 1)} disabled={currentPage <= 1} aria-label="Previous page">‹</button>
      <label className="small">
        Page{" "}
        <input
          className="page-input"
          inputMode="numeric"
          aria-label="Current page"
          value={draft}
          onFocus={(e) => {
            editing.current = true;
            e.target.select();
          }}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />{" "}
        of {pageCount}
      </label>
      <button className="tool-btn" onClick={() => onNavigate(currentPage + 1)} disabled={currentPage >= pageCount} aria-label="Next page">›</button>
    </div>
  );
}

function SearchBox({ query, onQueryChange, matchCount, activeIndex, onStep }) {
  const tooShort = query.trim().length > 0 && query.trim().length < MIN_QUERY_LENGTH;
  return (
    <div className="search">
      <input
        type="search"
        placeholder="Search in document"
        aria-label="Search in document"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onStep(e.shiftKey ? -1 : 1);
          if (e.key === "Escape") onQueryChange("");
        }}
      />
      {query.trim() && !tooShort && (
        <>
          <span className="small muted search-count" aria-live="polite">
            {matchCount ? `${activeIndex + 1} / ${matchCount}` : "No matches"}
          </span>
          <button className="tool-btn" onClick={() => onStep(-1)} disabled={!matchCount} aria-label="Previous match">↑</button>
          <button className="tool-btn" onClick={() => onStep(1)} disabled={!matchCount} aria-label="Next match">↓</button>
        </>
      )}
    </div>
  );
}

export default function ReaderToolbar({
  currentPage,
  pageCount,
  onNavigate,
  search,
  showContents,
  onToggleContents,
  settingsOpen,
  onToggleSettings,
}) {
  return (
    <div className="reader-toolbar">
      <button
        className={`tool-btn${showContents ? " on" : ""}`}
        onClick={onToggleContents}
        aria-pressed={showContents}
        title="Show contents"
      >
        ☰ Contents
      </button>
      <PageJump currentPage={currentPage} pageCount={pageCount} onNavigate={onNavigate} />
      <SearchBox {...search} />
      <button
        className={`tool-btn${settingsOpen ? " on" : ""}`}
        onClick={onToggleSettings}
        data-settings-toggle
        aria-expanded={settingsOpen}
        aria-haspopup="dialog"
        title="Reading settings"
      >
        Aa
      </button>
    </div>
  );
}
