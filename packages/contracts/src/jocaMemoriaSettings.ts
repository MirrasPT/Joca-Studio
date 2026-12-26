import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const clientFields = {};

export const serverFields = {
  /** Reviews the chats that are no assistant's too, which sends part of them to the text model. */
  jocaMemoryReviewAllChats: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
};

export const patchFields = {
  jocaMemoryReviewAllChats: Schema.optionalKey(Schema.Boolean),
};

export const projectFields = {};
