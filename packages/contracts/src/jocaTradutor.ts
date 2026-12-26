import * as Schema from "effect/Schema";
import { MessageId, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { JOCA_SETTING_ORIGINS } from "./jocaOrigem.ts";
import { JocaTranslationProblem } from "./jocaTradutorEstado.ts";
import { ModelSelection } from "./modelSelection.ts";

export const JocaTranslatorMode = JOCA_SETTING_ORIGINS.jocaTranslatorMode.schema;
export type JocaTranslatorMode = typeof JocaTranslatorMode.Type;
const phrase = TrimmedNonEmptyString.check(Schema.isMaxLength(1000));
export const JocaTranslationPoint = Schema.Struct({
  said: phrase,
  technical: phrase,
  term: phrase,
  meaning: Schema.optionalKey(phrase),
});
export type JocaTranslationPoint = typeof JocaTranslationPoint.Type;

const Technical = TrimmedNonEmptyString.check(Schema.isMaxLength(24000));
export const JocaTranslation = Schema.Struct({
  /** Only when the person rewrote the technical version; otherwise the points say it all. */
  technical: Schema.optionalKey(Technical),
  points: Schema.Array(JocaTranslationPoint).check(Schema.isMinLength(1), Schema.isMaxLength(16)),
  suggestion: Schema.optionalKey(phrase),
  question: Schema.optionalKey(phrase),
});
export type JocaTranslation = typeof JocaTranslation.Type;

export const JocaRequestPrepare = Schema.Struct({
  threadId: ThreadId,
  original: Schema.String.check(Schema.isMaxLength(24000)),
  locale: Schema.String.check(Schema.isMaxLength(64)),
  button: Schema.Boolean,
  alreadyTranslated: Schema.Boolean,
});
export type JocaRequestPrepare = typeof JocaRequestPrepare.Type;
export const JocaPreparedRequest = Schema.Struct({
  original: Schema.String,
  cleaned: Schema.String,
  technical: Schema.optionalKey(Technical),
  points: Schema.optionalKey(JocaTranslation.fields.points),
  suggestion: Schema.optionalKey(phrase),
  question: Schema.optionalKey(phrase),
  modelRef: Schema.optionalKey(ModelSelection),
  problem: Schema.optionalKey(JocaTranslationProblem),
});
export type JocaPreparedRequest = typeof JocaPreparedRequest.Type;

export const JocaTranslatorScope = Schema.Struct({
  threadId: ThreadId,
});
export type JocaTranslatorScope = typeof JocaTranslatorScope.Type;
export const JocaTranslatorPreferences = Schema.Struct({
  chat: Schema.NullOr(JocaTranslatorMode),
  assistant: Schema.NullOr(JocaTranslatorMode),
  assistantName: Schema.optionalKey(Schema.String),
});
export type JocaTranslatorPreferences = typeof JocaTranslatorPreferences.Type;
export const JocaTranslatorOverride = Schema.Struct({
  threadId: ThreadId,
  scope: Schema.Literals(["chat", "assistant"]),
  mode: Schema.NullOr(JocaTranslatorMode),
});
export type JocaTranslatorOverride = typeof JocaTranslatorOverride.Type;
export const JocaRequestCorrect = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 })),
  correction: phrase,
});
export type JocaRequestCorrect = typeof JocaRequestCorrect.Type;
/** A sent message still waiting for its translation. */
export const JocaRequestWaiting = Schema.Struct({ threadId: ThreadId, messageId: MessageId });
export type JocaRequestWaiting = typeof JocaRequestWaiting.Type;
/** Terms whose explanation was on screen; the next request does not explain them again. */
export const JocaTermsSeen = Schema.Struct({
  terms: Schema.Array(phrase).check(Schema.isMaxLength(16)),
});
export type JocaTermsSeen = typeof JocaTermsSeen.Type;
export const JocaCorrection = Schema.Struct({
  projectId: ProjectId,
  project: Schema.String,
  said: Schema.String,
  correction: Schema.String,
});
export type JocaCorrection = typeof JocaCorrection.Type;
export const JocaCorrectionForget = Schema.Struct({ projectId: ProjectId, said: Schema.String });
export type JocaCorrectionForget = typeof JocaCorrectionForget.Type;
export class JocaTranslatorError extends Schema.TaggedError<JocaTranslatorError>()(
  "JocaTranslatorError",
  {
    reason: Schema.Literals(["missing", "unavailable"]),
  },
) {}
