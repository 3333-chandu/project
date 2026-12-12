// Small DOM helpers.

/**
 * Character offset within `element`'s text at viewport point (x, y), e.g. where the
 * user clicked. Returns 0 if the browser can't tell (or the point is outside).
 */
export function textOffsetAt(element, x, y) {
  const doc = element.ownerDocument;
  let node;
  let offset;
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (!pos) return 0;
    node = pos.offsetNode;
    offset = pos.offset;
  } else if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (!range) return 0;
    node = range.startContainer;
    offset = range.startOffset;
  } else {
    return 0;
  }
  if (!node || !element.contains(node)) return 0;
  const range = doc.createRange();
  range.setStart(element, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** True while the user has text selected (so a click shouldn't trigger an action). */
export function hasTextSelection() {
  const sel = globalThis.getSelection?.();
  return Boolean(sel && !sel.isCollapsed && sel.toString().trim());
}

/** Whether `el` sits comfortably inside `container`'s visible area. */
export function isComfortablyVisible(el, container, margin = 60) {
  const r = el.getBoundingClientRect();
  const c = container.getBoundingClientRect();
  return r.top >= c.top + margin && r.bottom <= c.bottom - margin;
}
