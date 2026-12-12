export default function ContentsPanel({ contents, currentPage, onNavigate }) {
  const { entries, source } = contents;

  // The entry for the current position is the last one starting on or before this page.
  let activeKey = null;
  for (const e of entries) {
    if (e.page <= currentPage) activeKey = e.key;
  }

  return (
    <nav className="contents" aria-label="Contents">
      <h3 className="section-title">Contents</h3>
      {entries.length === 0 ? (
        <p className="muted small">This document has no outline or detectable headings.</p>
      ) : (
        <>
          {source === "headings" && <p className="muted small">Detected from headings</p>}
          <ul>
            {entries.map((e) => (
              <li key={e.key}>
                <button
                  className={`contents-item${e.key === activeKey ? " active" : ""}`}
                  style={{ paddingLeft: `${(Math.min(e.level, 4) - 1) * 14 + 8}px` }}
                  onClick={() => onNavigate(e.page)}
                  title={`${e.title} (page ${e.page})`}
                >
                  <span className="contents-title">{e.title}</span>
                  <span className="muted small">{e.page}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </nav>
  );
}
