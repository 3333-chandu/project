import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { getProgress } from "../../api/client.js";
import { usePreferences } from "../../lib/preferences.js";
import { buildWordIndex, percentAt, useProgressSaver } from "../../lib/progress.js";
import { buildContents, findMatches } from "../../lib/text.js";
import ResumeNotice from "../ResumeNotice.jsx";
import ContentsPanel from "./ContentsPanel.jsx";
import PageView from "./PageView.jsx";
import ReaderSettings from "./ReaderSettings.jsx";
import ReaderToolbar from "./ReaderToolbar.jsx";

// A page counts as "current" once its top passes this far below the viewport top.
const CURRENT_PAGE_OFFSET = 80;

/** Group matches as page number -> block index -> matches, for cheap per-block lookup. */
function groupMatches(matches) {
  const byPage = new Map();
  for (const m of matches) {
    if (!byPage.has(m.page)) byPage.set(m.page, new Map());
    const byBlock = byPage.get(m.page);
    if (!byBlock.has(m.block)) byBlock.set(m.block, []);
    byBlock.get(m.block).push(m);
  }
  return byPage;
}

/**
 * Read Mode: the original document text with navigation, search and reading settings.
 * The reading position is saved as you scroll and restored next time.
 * Mount with key={document.id} so per-document state resets when switching documents.
 */
export default function ReadMode({ document, onProgress }) {
  const { content } = document;
  const pageCount = content.pages.length;

  const [prefs, updatePrefs, resetPrefs] = usePreferences();
  const [currentPage, setCurrentPage] = useState(1);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState(null);

  const wordIndex = useMemo(() => buildWordIndex(content.pages), [content.pages]);
  const progress = useProgressSaver(document.id, "read", onProgress);
  // Don't save until the saved position has been restored (or found missing),
  // otherwise opening the document would overwrite it with page 1.
  const restored = useRef(false);

  const scrollRef = useRef(null);
  const settingsRef = useRef(null);
  const pageNodes = useRef(new Map());
  const pageRefCallbacks = useRef(new Map());

  // Stable ref callbacks per page so memoised PageViews don't re-render needlessly.
  const pageRef = useCallback((number) => {
    if (!pageRefCallbacks.current.has(number)) {
      pageRefCallbacks.current.set(number, (node) => {
        if (node) pageNodes.current.set(number, node);
        else pageNodes.current.delete(number);
      });
    }
    return pageRefCallbacks.current.get(number);
  }, []);

  const contents = useMemo(() => buildContents(content), [content]);

  // Searching a long document is not instant; let typing stay responsive.
  const deferredQuery = useDeferredValue(query);
  const matches = useMemo(
    () => findMatches(content.pages, deferredQuery, prefs.preserveLineBreaks),
    [content.pages, deferredQuery, prefs.preserveLineBreaks],
  );
  const matchesByPage = useMemo(() => groupMatches(matches), [matches]);
  const activeMatch = matches[activeIndex] ?? null;

  useEffect(() => setActiveIndex(0), [matches]);

  // Bring the active match into view.
  useEffect(() => {
    if (!activeMatch) return;
    scrollRef.current
      ?.querySelector(`[data-match="${activeMatch.id}"]`)
      ?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [activeMatch]);

  // Track which page is at the top of the reading area.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return undefined;
    // Browsers already deliver scroll events at most once per frame.
    const onScroll = () => {
      const threshold = container.getBoundingClientRect().top + CURRENT_PAGE_OFFSET;
      let current = 1;
      for (const [number, node] of pageNodes.current) {
        if (node.getBoundingClientRect().top <= threshold && number > current) current = number;
      }
      setCurrentPage(current);
      if (!restored.current) return;
      // The reading position is the first block on that page not yet scrolled past.
      let block = 0;
      for (const el of pageNodes.current.get(current)?.querySelectorAll("[data-block]") ?? []) {
        block = Number(el.dataset.block);
        if (el.getBoundingClientRect().bottom > threshold) break;
      }
      progress.save({ page: current, block, percent: percentAt(wordIndex, current, block) });
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
  }, [progress, wordIndex]);

  // Restore the saved reading position.
  useEffect(() => {
    let cancelled = false;
    getProgress(document.id)
      .then((saved) => {
        const pos = saved.modes?.read;
        if (cancelled || !pos || (pos.page === 1 && !pos.block)) return;
        const target =
          scrollRef.current?.querySelector(`[data-page="${pos.page}"] [data-block="${pos.block ?? 0}"]`) ??
          pageNodes.current.get(pos.page);
        target?.scrollIntoView({ block: "start", behavior: "instant" });
        setCurrentPage(pos.page);
        setNotice(`Continuing where you left off: page ${pos.page} (${Math.round(pos.percent)}%).`);
      })
      .catch(() => {})
      .finally(() => {
        restored.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [document.id]);

  // Close the settings popover on outside click or Escape.
  useEffect(() => {
    if (!settingsOpen) return undefined;
    const onPointer = (e) => {
      if (settingsRef.current?.contains(e.target) || e.target.closest?.("[data-settings-toggle]")) return;
      setSettingsOpen(false);
    };
    const onKey = (e) => e.key === "Escape" && setSettingsOpen(false);
    window.document.addEventListener("mousedown", onPointer);
    window.document.addEventListener("keydown", onKey);
    return () => {
      window.document.removeEventListener("mousedown", onPointer);
      window.document.removeEventListener("keydown", onKey);
    };
  }, [settingsOpen]);

  const navigate = useCallback(
    (number) => {
      const target = Math.min(pageCount, Math.max(1, number));
      pageNodes.current.get(target)?.scrollIntoView({ block: "start", behavior: "instant" });
      setCurrentPage(target);
    },
    [pageCount],
  );

  const closeNotice = useCallback(() => setNotice(null), []);

  const stepMatch = useCallback(
    (delta) => {
      if (!matches.length) return;
      setActiveIndex((i) => (i + delta + matches.length) % matches.length);
    },
    [matches.length],
  );

  return (
    <div
      className="reader"
      data-theme={prefs.theme}
      data-font={prefs.fontFamily}
      style={{ "--reader-font-size": `${prefs.fontSize}px`, "--reader-line-height": prefs.lineHeight }}
    >
      <ReaderToolbar
        currentPage={currentPage}
        pageCount={pageCount}
        onNavigate={navigate}
        search={{
          query,
          onQueryChange: setQuery,
          matchCount: matches.length,
          activeIndex,
          onStep: stepMatch,
        }}
        showContents={prefs.showContents}
        onToggleContents={() => updatePrefs({ showContents: !prefs.showContents })}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
      />

      {settingsOpen && (
        <div ref={settingsRef} className="settings-anchor">
          <ReaderSettings prefs={prefs} onChange={updatePrefs} onReset={resetPrefs} />
        </div>
      )}

      {notice && (
        <ResumeNotice
          message={notice}
          onClose={closeNotice}
          onStartOver={() => {
            closeNotice();
            if (scrollRef.current) scrollRef.current.scrollTop = 0;
            setCurrentPage(1);
            progress.save({ page: 1, block: 0, percent: 0 });
          }}
        />
      )}

      <div className="reader-main">
        {prefs.showContents && (
          <ContentsPanel contents={contents} currentPage={currentPage} onNavigate={navigate} />
        )}
        <div className="reader-scroll" ref={scrollRef} tabIndex={-1}>
          <div className="reader-column">
            {content.warnings.map((w) => (
              <p key={w} className="warning">{w}</p>
            ))}
            {content.pages.map((page) => (
              <PageView
                key={page.number}
                ref={pageRef(page.number)}
                page={page}
                preserveLineBreaks={prefs.preserveLineBreaks}
                matchesByBlock={matchesByPage.get(page.number)}
                activeMatchId={activeMatch?.page === page.number ? activeMatch.id : null}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
