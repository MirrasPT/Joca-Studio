import * as Schema from "effect/Schema";

const id = Schema.String.check(Schema.isUUID());
export const JocaVoiceFocus = Schema.Struct({
  focusToken: id,
  app: Schema.String,
  pictures: Schema.Boolean,
});
export type JocaVoiceFocus = typeof JocaVoiceFocus.Type;
export const JocaVoiceDelivery = Schema.Struct({
  jobId: id,
  focusToken: id,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
});
export type JocaVoiceDelivery = typeof JocaVoiceDelivery.Type;
export const JocaVoiceResult = Schema.Literals(["pasted", "copied", "blocked"]);
export type JocaVoiceResult = typeof JocaVoiceResult.Type;
/**
 * "unsure": the program took the text but the box does not show it, so it was copied as well.
 * "unrestored": pasted, but what the person had copied before could not be put back.
 */
export const JocaVoiceDelivered = Schema.Literals([
  "pasted",
  "unrestored",
  "unsure",
  "copied",
  "blocked",
]);
export type JocaVoiceDelivered = typeof JocaVoiceDelivered.Type;
export const JocaVoicePicture = Schema.Struct({
  focusToken: id,
  excluded: Schema.Array(Schema.String.check(Schema.isMaxLength(256))).check(
    Schema.isMaxLength(256),
  ),
});
export type JocaVoicePicture = typeof JocaVoicePicture.Type;
