import { useCallback, useEffect, useMemo, useRef } from "react";
import { saveProgress } from "../api/client.js";

export const SAVE_DELAY_MS = 1500;

/**
 * Word index for percentage calculations: for each block, the words before it and the
 * words up to its end. Percent = words before the reading position / all words.
 */
export function buildWordIndex(pages) {
  const blocks = new Map();
  let total = 0;
  for (const page of pages) {
    for (const block of page.blocks) {
      const start = total;
      total += block.text.split(/\s+/).filter(Boolean).length;
      blocks.set(`${page.number}:${block.index}`, { start, end: total });
    }
  }
  return { blocks, total };
}

/** 0–100: how far a position (page, block, optional fraction of the block) is into the text. */
export function percentAt(index, page, block, blockFraction = 0) {
  const entry = index.blocks.get(`${page}:${block}`);
  if (!index.total || !entry) return 0;
  const words = entry.start + (entry.end - entry.start) * Math.min(1, Math.max(0, blockFraction));
  return Math.round((words / index.total) * 1000) / 10;
}

/**
 * Debounced progress saving for one document and mode.
 * - save(position) queues the latest position; it is sent after SAVE_DELAY_MS of quiet.
 * - flush() sends immediately (e.g. on pause).
 * - Pending positions are flushed when the component unmounts or the page is hidden/closed,
 *   using `keepalive` so the request survives the page closing.
 * onSaved(result) lets the library update its progress display.
 */
export function useProgressSaver(docId, mode, onSaved) {
  const pending = useRef(null);
  const lastSent = useRef(null);
  const timer = useRef(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const send = useCallback(
    (keepalive = false) => {
      clearTimeout(timer.current);
      timer.current = null;
      const position = pending.current;
      pending.current = null;
      if (!position) return;
      const body = JSON.stringify(position);
      if (body === lastSent.current) return;
      lastSent.current = body;
      saveProgress(docId, mode, position, { keepalive })
        .then((saved) => onSavedRef.current?.(saved))
        .catch(() => {
          lastSent.current = null; // try again with the next update
        });
    },
    [docId, mode],
  );

  const save = useCallback(
    (position) => {
      pending.current = position;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => send(false), SAVE_DELAY_MS);
    },
    [send],
  );

  useEffect(() => {
    const onHide = () => send(true);
    const onVisibility = () => document.visibilityState === "hidden" && send(true);
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      send(true);
    };
  }, [send]);

  return useMemo(() => ({ save, flush: () => send(false) }), [save, send]);
}
