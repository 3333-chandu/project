// How code is read aloud. Keep in step with speakable_code() in backend/app/video/text.py.

const WORDS = [
  [/===/g, " triple equals "], [/!==?/g, " not equals "], [/==/g, " double equals "],
  [/<=/g, " less than or equal to "], [/>=/g, " greater than or equal to "], [/=>|->/g, " arrow "],
  [/:=/g, " colon equals "], [/\+=/g, " plus equals "], [/-=/g, " minus equals "], [/\*=/g, " times equals "],
  [/\/=/g, " divide equals "], [/\+\+/g, " plus plus "], [/&&/g, " and "], [/\|\|/g, " or "],
  [/(?<=\w)\.(?=[A-Za-z_])/g, " dot "], [/^\s*(?:#(?!include)|\/\/)/g, "comment: "],
  [/=/g, " equals "], [/</g, " less than "], [/>/g, " greater than "], [/\+/g, " plus "], [/\*/g, " times "],
  [/(?<=\s)\/(?=\s)/g, " divided by "], [/(?<=\s)-(?=\s)/g, " minus "], [/%/g, " percent "],
  [/_/g, " "], [/[()[\]{};:]+/g, ", "],
];

/** One line of code in words, e.g. "total += item" -> "total plus equals item". */
export function speakableCode(line) {
  for (const [pattern, words] of WORDS) line = line.replace(pattern, words);
  return line
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/(?:,\s*)+/g, ", ")
    .replace(/^[ ,]+|[ ,]+$/g, "");
}

export const codeQuestion = (lines) =>
  `Code example, ${lines === 1 ? "1 line" : `${lines} lines`}. Shall I read it, or skip it?`;
