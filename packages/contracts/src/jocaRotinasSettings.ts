import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const clientFields = {};

export const serverFields = {
  /** Where the person is, as told by the app they last opened. `null`: no app has said it yet. */
  jocaRoutineTimeZone: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
};

export const patchFields = {
  jocaRoutineTimeZone: Schema.optionalKey(Schema.NullOr(Schema.String)),
};

export const projectFields = {};
