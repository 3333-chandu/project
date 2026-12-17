import { forwardRef, memo } from "react";
import { hasTextSelection, textOffsetAt } from "../../lib/dom.js";
import { displayText, splitByMatches, splitForSpeech } from "../../lib/text.js";

function searchChildren(text, matches, activeMatchId) {
  return splitByMatches(text, matches).map((seg, i) =>
    seg.matchId === null ? (
      seg.text
    ) : (
      <mark key={i} data-match={seg.matchId} className={seg.matchId === activeMatchId ? "match active" : "match"}>
        {seg.text}
      </mark>
    ),
  );
}

function speechChildren(text, speech) {
  return splitForSpeech(text, speech).map((part, i) => {
    if (part.kind === "plain") return part.text;
    if (part.kind === "word") {
      return (
        <mark key={i} className="speech-word">
          {part.text}
        </mark>
      );
    }
    return (
      <span key={i} className="speech-sentence">
        {part.text}
      </span>
    );
  });
}

function Block({ block, preserveLineBreaks, matches, activeMatchId, speech, onActivate }) {
  const text = displayText(block, preserveLineBreaks);
  const Tag = { heading: "h3", code: "pre", note: "aside" }[block.role] ?? "p";
  const classes = ["block"];
  if (block.role && block.role !== "paragraph") classes.push(`block-${block.role}`);
  if (speech) classes.push("speaking");
  if (onActivate) classes.push("activatable");

  let children = text;
  if (speech) children = speechChildren(text, speech);
  else if (matches.length) children = searchChildren(text, matches, activeMatchId);

  const interactive = onActivate
    ? {
        tabIndex: 0,
        title: "Click a word to read aloud from there",
        onClick: (e) => {
          if (hasTextSelection()) return; // the user is selecting text, not asking to play
          onActivate(block.index, textOffsetAt(e.currentTarget, e.clientX, e.clientY));
        },
        onKeyDown: (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onActivate(block.index, 0);
          }
        },
      }
    : {};

  return (
    <Tag className={classes.join(" ")} data-block={block.index} aria-current={speech ? "true" : undefined} {...interactive}>
      {children}
    </Tag>
  );
}

/**
 * One document page, shared by Read and Listen modes.
 * - matchesByBlock: block index -> search matches (Read Mode)
 * - speech: { block, sentenceStart, sentenceEnd, wordStart?, wordEnd? } for the block
 *   being read aloud on this page, or null (Listen Mode). Offsets are into the block's
 *   displayed text.
 * - onBlockActivate(pageNumber, blockIndex, charOffset): makes blocks clickable.
 */
const PageView = forwardRef(function PageView(
  { page, preserveLineBreaks, matchesByBlock, activeMatchId, speech = null, onBlockActivate },
  ref,
) {
  const activate = onBlockActivate
    ? (blockIndex, offset) => onBlockActivate(page.number, blockIndex, offset)
    : null;
  return (
    <section ref={ref} className="page" data-page={page.number} aria-label={`Page ${page.number}`}>
      <div className="page-number">Page {page.number}</div>
      {page.blocks.length === 0 ? (
        <p className="muted">(No text on this page)</p>
      ) : (
        page.blocks.map((block) => (
          <Block
            key={block.index}
            block={block}
            preserveLineBreaks={preserveLineBreaks}
            matches={matchesByBlock?.get(block.index) ?? []}
            activeMatchId={activeMatchId}
            speech={speech?.block === block.index ? speech : null}
            onActivate={activate}
          />
        ))
      )}
    </section>
  );
});

export default memo(PageView);
