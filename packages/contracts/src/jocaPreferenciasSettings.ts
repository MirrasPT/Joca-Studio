/** The person's choices, as each machine keeps them. Read and merged in `jocaPreferencias.ts`. */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { IsoDateTime } from "./baseSchemas.ts";

/** The largest dictionary a person may keep, 450,000 characters, with each one escaped in JSON. */
export const JOCA_PERSON_VALUE_MAX = 3_000_000;
/** More than the largest list and what it remembers of the elements taken out. */
const ITEMS_MAX = 2_000;

const ItemVersion = Schema.Struct({
  revision: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  updatedAt: IsoDateTime,
  removed: Schema.optionalKey(Schema.Literal(true)),
});

/**
 * One choice with its version. `value` is JSON text, so merging a settings patch never mixes the
 * insides of two values; `null` means "as the app ships" and still outranks an older choice.
 */
export const JocaPersonEntry = Schema.Struct({
  value: Schema.NullOr(Schema.String.check(Schema.isMaxLength(JOCA_PERSON_VALUE_MAX))),
  revision: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  updatedAt: IsoDateTime,
  /** The versions this one already took into account: any other is a choice made at the same time. */
  after: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMaxLength(60))).check(Schema.isMaxLength(12)),
  ),
  /** For a list: when each element was last added or removed, so two lists join by element. */
  items: Schema.optionalKey(
    Schema.Record(Schema.String, ItemVersion).check(
      Schema.makeFilter((items) => {
        const ids = Object.keys(items);
        return (
          (ids.length <= ITEMS_MAX && ids.every((id) => id.length <= 300)) ||
          "A choice has too many elements, or one with too long a name."
        );
      }),
    ),
  ),
});
export type JocaPersonEntry = typeof JocaPersonEntry.Type;

export const JocaPersonEntries = Schema.Record(Schema.String, JocaPersonEntry);
export type JocaPersonEntries = typeof JocaPersonEntries.Type;

export const clientFields = {};

export const serverFields = {
  jocaPerson: JocaPersonEntries.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
};

/** Not in the general settings change: only `joca.personSettingsPut` compares versions. */
export const patchFields = {};

export const projectFields = {};
