import { useEffect, useState } from "react";

// Higher-quality voices that browsers ship for free (e.g. Edge "Online (Natural)",
// Chrome "Google ..."). Preferred when picking a default.
const NATURAL = /natural|neural|online|google|premium|enhanced/i;

const langPrefix = (lang) => (lang || "").toLowerCase().split(/[-_]/)[0];

function score(voice, lang) {
  let s = 0;
  if (voice.lang?.toLowerCase() === lang.toLowerCase()) s += 4;
  else if (langPrefix(voice.lang) === langPrefix(lang)) s += 3;
  // Our own natural voices speak English and work offline.
  if (voice.natural && langPrefix(voice.lang) === langPrefix(lang)) s += 3;
  if (NATURAL.test(voice.name)) s += 2;
  if (voice.localService) s += 0.5; // works offline
  if (voice.default) s += 0.25;
  return s;
}

/** Voices matching the language first (best quality first), then everything else by name. */
export function sortVoices(voices, lang) {
  return [...voices].sort((a, b) => score(b, lang) - score(a, lang) || a.name.localeCompare(b.name));
}

/** The saved voice if still installed, otherwise the best match for `lang`. */
export function pickVoice(voices, lang, savedURI) {
  if (!voices.length) return null;
  return voices.find((v) => v.voiceURI === savedURI) ?? sortVoices(voices, lang)[0];
}

export function isNaturalVoice(voice) {
  return NATURAL.test(voice.name);
}

/** Installed speech voices. Many browsers load them asynchronously. */
export function useVoices(synth) {
  const [voices, setVoices] = useState(() => synth?.getVoices?.() ?? []);

  useEffect(() => {
    if (!synth?.addEventListener) return undefined;
    const update = () => setVoices(synth.getVoices());
    update();
    synth.addEventListener("voiceschanged", update);
    return () => synth.removeEventListener("voiceschanged", update);
  }, [synth]);

  return voices;
}
