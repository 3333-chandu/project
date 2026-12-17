import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getProgress } from "../../api/client.js";
import { usePreferences } from "../../lib/preferences.js";
import { buildWordIndex, percentAt, useProgressSaver } from "../../lib/progress.js";
import { STATUS } from "../../lib/speech/controller.js";
import { isComfortablyVisible } from "../../lib/dom.js";
import { buildPlaylist, locate } from "../../lib/speech/segments.js";
import { HybridSynth } from "../../lib/speech/hybrid.js";
import { useSpeech } from "../../lib/speech/useSpeech.js";
import { pickVoice, sortVoices, useVoices } from "../../lib/speech/voices.js";
import PageView from "../reader/PageView.jsx";
import ResumeNotice from "../ResumeNotice.jsx";
import ListenPlayer from "./ListenPlayer.jsx";

// Typical narration speed at 1× (words per minute), used for time estimates.
const SPEECH_WPM = 160;

const isTypingTarget = (el) =>
  Boolean(el?.closest?.("input, select, textarea, button, [contenteditable='true']"));

/**
 * Listen Mode: reads the document's original text aloud with a natural voice from the
 * server, or one of the browser's own. On reaching code it asks whether to read it. The sentence being read is highlighted, with the current word
 * highlighted in sync with the voice. Click any word to start reading from there.
 * Mount with key={document.id}.
 */
export default function ListenMode({ document, onProgress }) {
  const { content } = document;
  const [prefs, updatePrefs] = usePreferences();
  const lang = navigator.language || "en-US";

  const segments = useMemo(() => buildPlaylist(content.pages), [content.pages]);
  const wordsBefore = useMemo(() => {
    const acc = [0];
    for (const s of segments) acc.push(acc[acc.length - 1] + s.words);
    return acc;
  }, [segments]);

  const [synth] = useState(() => new HybridSynth());
  useEffect(() => {
    synth.loadNaturalVoices();
  }, [synth]);
  const rawVoices = useVoices(synth);
  const hasCode = useMemo(() => segments.some((s) => s.role === "code"), [segments]);
  const voices = useMemo(() => sortVoices(rawVoices, lang), [rawVoices, lang]);
  const voice = useMemo(() => pickVoice(voices, lang, prefs.voiceURI), [voices, lang, prefs.voiceURI]);

  const { supported, state, controls } = useSpeech(segments, {
    synth,
    rate: prefs.rate,
    voice,
    codePolicy: prefs.codeAloud,
  });
  const current = segments[state.index] ?? null;

  const scrollRef = useRef(null);

  // ---- Reading progress: save the spoken position, restore it on open.
  const wordIndex = useMemo(() => buildWordIndex(content.pages), [content.pages]);
  const blockEnds = useMemo(() => {
    const ends = new Map();
    for (const s of segments) ends.set(`${s.page}:${s.block}`, s.end);
    return ends;
  }, [segments]);
  const progress = useProgressSaver(document.id, "listen", onProgress);
  const [notice, setNotice] = useState(null);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    if (!controls) return undefined;
    let cancelled = false;
    getProgress(document.id)
      .then((saved) => {
        const pos = saved.modes?.listen;
        if (cancelled || !pos) return;
        const at = locate(segments, pos.page, pos.block ?? 0, pos.char_offset ?? 0);
        if (!at || (at.index === 0 && at.offset === 0)) return;
        controls.cue(at.index, at.offset);
        setNotice(`Ready to continue from page ${pos.page} (${Math.round(pos.percent)}%). Press play.`);
      })
      .catch(() => {})
      .finally(() => !cancelled && setRestored(true));
    return () => {
      cancelled = true;
    };
  }, [document.id, segments, controls]);

  useEffect(() => {
    if (!restored || !current) return;
    if (state.status === STATUS.IDLE) return;
    const blockLength = blockEnds.get(`${current.page}:${current.block}`) || 1;
    const offset = state.status === STATUS.ENDED ? current.end : current.start + state.charIndex;
    progress.save({
      page: current.page,
      block: current.block,
      char_offset: offset,
      percent: percentAt(wordIndex, current.page, current.block, offset / blockLength),
    });
    if (state.status !== STATUS.PLAYING) progress.flush();
  }, [restored, state.charIndex, state.status, current, blockEnds, wordIndex, progress]);

  // Highlight range for the block being read, in the block's display-text offsets.
  const wordStart = state.word?.start;
  const wordEnd = state.word?.end;
  const asking = state.status === STATUS.ASKING;
  const highlighting = state.status === STATUS.PLAYING || state.status === STATUS.PAUSED || asking;
  const speech = useMemo(() => {
    if (!highlighting || !current) return null;
    const range = { block: current.block, sentenceStart: current.start, sentenceEnd: current.end };
    if (prefs.highlightWords && wordStart != null) {
      range.wordStart = current.start + wordStart;
      range.wordEnd = current.start + wordEnd;
    }
    return range;
  }, [highlighting, current, prefs.highlightWords, wordStart, wordEnd]);

  // Follow along: scroll only when the word (or sentence) being read drifts out of the
  // comfortable middle of the view, so the page doesn't jump on every word.
  useEffect(() => {
    const container = scrollRef.current;
    if (!speech || !prefs.followAlong || !container) return;
    const target =
      container.querySelector(".speech-word") ??
      container.querySelector(".speech-sentence") ??
      container.querySelector(".block.speaking");
    if (target && !isComfortablyVisible(target, container)) {
      target.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [speech, prefs.followAlong]);

  // Keyboard: Space = play/pause, ←/→ = previous/next part.
  useEffect(() => {
    if (!controls) return undefined;
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || isTypingTarget(e.target)) return;
      if (e.key === " ") {
        e.preventDefault();
        controls.toggle();
      } else if (e.key === "ArrowRight") {
        controls.next();
      } else if (e.key === "ArrowLeft") {
        controls.previous();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controls]);

  const onBlockActivate = useCallback(
    (page, block, charOffset) => {
      const position = locate(segments, page, block, charOffset);
      if (position) controls?.playFrom(position.index, position.offset);
    },
    [segments, controls],
  );

  if (!supported) {
    return (
      <div className="mode-message">
        <h3>Listening isn't available in this browser</h3>
        <p className="muted">
          Listen Mode uses your browser's built-in text-to-speech. Try a recent version of
          Microsoft Edge, Google Chrome, Safari or Firefox.
        </p>
      </div>
    );
  }

  if (!segments.length) {
    return (
      <div className="mode-message">
        <h3>Nothing to read aloud</h3>
        <p className="muted">This document has no selectable text.</p>
      </div>
    );
  }

  const remainingWords = wordsBefore[wordsBefore.length - 1] - wordsBefore[state.status === STATUS.ENDED ? segments.length : state.index];
  const remainingMinutes = Math.max(0, Math.ceil(remainingWords / (SPEECH_WPM * prefs.rate)));

  return (
    <div
      className="reader listen"
      data-theme={prefs.theme}
      data-font={prefs.fontFamily}
      style={{ "--reader-font-size": `${prefs.fontSize}px`, "--reader-line-height": prefs.lineHeight }}
    >
      <ListenPlayer
        state={state}
        total={segments.length}
        current={current}
        controls={controls}
        remainingMinutes={remainingMinutes}
        rate={prefs.rate}
        onRateChange={(rate) => updatePrefs({ rate })}
        voices={voices}
        voice={voice}
        lang={lang}
        onVoiceChange={(voiceURI) => updatePrefs({ voiceURI })}
        followAlong={prefs.followAlong}
        onFollowChange={(followAlong) => updatePrefs({ followAlong })}
        highlightWords={prefs.highlightWords}
        onHighlightWordsChange={(highlightWords) => updatePrefs({ highlightWords })}
        codeAloud={hasCode ? prefs.codeAloud : null}
        onCodeAloudChange={(codeAloud) => updatePrefs({ codeAloud })}
        onAnswerCode={(choice, always) => {
          if (always) updatePrefs({ codeAloud: choice });
          controls.answerCode(choice);
        }}
      />
      {notice && (
        <ResumeNotice
          message={notice}
          onClose={() => setNotice(null)}
          onStartOver={() => {
            setNotice(null);
            controls?.stop();
            progress.save({ page: segments[0].page, block: segments[0].block, char_offset: 0, percent: 0 });
          }}
        />
      )}
      <div className="reader-main">
        <div className="reader-scroll" ref={scrollRef}>
          <div className="reader-column">
            <p className="muted small listen-hint">
              Click any word to start reading from there. The text is read exactly as written.
            </p>
            {content.pages.map((page) => (
              <PageView
                key={page.number}
                page={page}
                preserveLineBreaks={false}
                speech={current?.page === page.number ? speech : null}
                onBlockActivate={onBlockActivate}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
