import { expect, it } from "vite-plus/test";

import { jocaAudioWords } from "@t3tools/shared/jocaAudio";

import { jocaAudioWritten } from "./joca-audio-written.ts";

const at = (text: string, caret: number) => ({ text, selection: { start: caret, end: caret } });

it.each([
  { start: at("", 0), sent: at("", 0), whole: "words" },
  { start: at("before", 6), sent: at("before", 6), whole: "before words" },
  { start: at("one two", 3), sent: at("one two", 7), whole: "one words two" },
  { start: at("one", 3), sent: at("one more", 8), whole: "one more words" },
])("puts the words where dictation puts them: $whole", ({ start, sent, whole }) => {
  expect(jocaAudioWords(jocaAudioWritten(start, sent, "en"), "words")).toBe(whole);
});
