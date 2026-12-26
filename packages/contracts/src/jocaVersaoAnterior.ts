/** Going back to the version of the app used before this one. Desktop only. */
import * as Schema from "effect/Schema";

export const JocaPreviousVersion = Schema.Union([
  /** No updater that can go back on this computer: nothing is shown. */
  Schema.Struct({ state: Schema.Literal("unsupported") }),
  /** This computer has no data from an earlier version. */
  Schema.Struct({ state: Schema.Literal("none") }),
  /** The data holds database migrations the earlier version does not know. */
  Schema.Struct({
    state: Schema.Literal("incompatible"),
    version: Schema.String,
    migrations: Schema.Array(Schema.String),
  }),
  /** Neither kept on this computer nor published. */
  Schema.Struct({ state: Schema.Literal("missing-app"), version: Schema.String }),
  Schema.Struct({
    state: Schema.Literal("ready"),
    version: Schema.String,
    source: Schema.Literals(["saved", "published"]),
  }),
]);
export type JocaPreviousVersion = typeof JocaPreviousVersion.Type;

export const JocaGoBackFailure = Schema.Literals(["changed", "backup", "download", "install"]);
export type JocaGoBackFailure = typeof JocaGoBackFailure.Type;

export const JocaGoBackResult = Schema.Struct({
  /** `null` when the app is closing to open the earlier version. */
  failure: Schema.NullOr(JocaGoBackFailure),
  detail: Schema.String,
});
export type JocaGoBackResult = typeof JocaGoBackResult.Type;
