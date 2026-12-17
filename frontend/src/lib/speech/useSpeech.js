import { useEffect, useMemo, useRef, useState } from "react";
import { isSpeechSupported, SpeechController, STATUS } from "./controller.js";
import { Utterance } from "./hybrid.js";

const INITIAL = { status: STATUS.IDLE, index: 0, charIndex: 0, charLength: 0, error: null };

/**
 * React binding for SpeechController. Loads `segments`, applies rate/voice, and stops
 * speaking when the component unmounts or the page is closed.
 */
export function useSpeech(segments, { synth, rate, voice, codePolicy }) {
  const supported = isSpeechSupported() || Boolean(voice?.natural);
  const [state, setState] = useState(INITIAL);
  const ref = useRef(null);
  if (supported && !ref.current) ref.current = new SpeechController({ synth, Utterance });
  const ctl = ref.current;

  useEffect(() => {
    if (!ctl) return undefined;
    ctl.onChange = setState;
    ctl.load(segments);
    return () => ctl.dispose();
  }, [ctl, segments]);

  useEffect(() => ctl?.setRate(rate), [ctl, rate]);
  useEffect(() => ctl?.setVoice(voice), [ctl, voice]);
  useEffect(() => ctl?.setCodePolicy(codePolicy), [ctl, codePolicy]);

  // Browsers may keep talking after navigation away from the page.
  useEffect(() => {
    if (!ctl) return undefined;
    const stop = () => ctl.stop();
    window.addEventListener("pagehide", stop);
    return () => window.removeEventListener("pagehide", stop);
  }, [ctl]);

  const controls = useMemo(
    () =>
      ctl
        ? {
            playFrom: (index, offset) => ctl.playFrom(index, offset),
            answerCode: (choice) => ctl.answerCode(choice),
            toggle: () => ctl.toggle(),
            stop: () => ctl.stop(),
            next: () => ctl.next(),
            previous: () => ctl.previous(),
            seek: (index) => ctl.seek(index),
            cue: (index, offset) => ctl.cue(index, offset),
          }
        : null,
    [ctl],
  );

  return { supported, state, controls };
}
