import { type JocaPreparedRequest, JocaTranslation } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const START =
  "\n\n[Joca Studio: technical interpretation of the request above. The person's own words always take precedence over the points. `technical`, when present, is a version the person rewrote and takes precedence over everything. `suggestion` is not a request: never act on it. If `question` is present, ask only that question before working.]\n";
const END = "\n[/Joca Studio]";
/** Leaves room for attachments and references inside the provider's turn limit. */
const MAX_LENGTH = 100_000;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(JocaTranslation));

/** One message with both versions, also when the recording crosses a machine link. */
export function jocaRequestText(
  { cleaned, points, suggestion, question }: Omit<JocaPreparedRequest, "original">,
  rewritten?: string,
) {
  if (!points?.length) return cleaned;
  const text =
    cleaned + START + JSON.stringify({ technical: rewritten, points, suggestion, question }) + END;
  return text.length <= MAX_LENGTH && readJocaRequest(text) ? text : cleaned;
}

/** `original` keeps whatever the composer added around the translation, such as references. */
export function readJocaRequest(text: string) {
  const start = text.lastIndexOf(START);
  if (start < 0) return null;
  const end = text.indexOf(END, start);
  if (end < 0) return null;
  const payload = decode(text.slice(start + START.length, end));
  return payload._tag === "Some"
    ? { ...payload.value, original: text.slice(0, start) + text.slice(end + END.length) }
    : null;
}

/** What the person wrote, without the version meant for the agent. */
export const jocaRequestWords = (text: string) => readJocaRequest(text)?.original ?? text;

/** The same for search, whose index flattens the text around the version meant for the agent. */
export function withoutJocaRequest(text: string) {
  const start = text.lastIndexOf("[Joca Studio: technical interpretation of the request above.");
  const end = text.indexOf("[/Joca Studio]", start);
  return start < 0 || end < 0
    ? text
    : text.slice(0, start).trimEnd() + text.slice(end + "[/Joca Studio]".length);
}

export function needsJocaTranslation(text: string) {
  const words = text.trim();
  if (
    words.length > 24000 ||
    words.startsWith("/") ||
    words.includes(START) ||
    words.split(/\s+/).length < 7
  )
    return false;
  if (
    /^(?:import |export |const |function |class |def |#!)/m.test(words) ||
    /^(?:[-*]|\d+\.)\s/m.test(words)
  )
    return false;
  // `\b` only knows ASCII letters, so it never ends a word such as «aí».
  return (
    /(?<![\p{L}\p{N}])(?:aquil[oa]|coisa[s]?|tipo|cena|sei lá|aí|ali|assim|estranh\p{L}*|apertad\p{L}*|esquisit\p{L}*|queria|gostava|quero|parece|quando|depois|fic[ao]|dá para|não (?:dá|sei|faz|consigo|aparece|acontece)|se calhar|somehow|thing|stuff|weird|when|maybe|kind of|looks|feels|doesn.t|would like)(?![\p{L}\p{N}])/iu.test(
      words,
    ) ||
    (words.split(/\s+/).length > 24 && !/[.!?;:\n]/.test(words))
  );
}
