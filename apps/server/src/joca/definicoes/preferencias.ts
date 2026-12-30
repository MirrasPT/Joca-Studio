import {
  decodeJocaPersonText,
  type JocaPersonEntries,
  type JocaPersonEntry,
  type JocaPersonSettingsPutResult,
  JocaPersonSettingsError,
  jocaPersonSetting,
  jocaPersonValue,
  jocaPersonValueProblem,
} from "@t3tools/contracts";
import {
  editJocaPersonList,
  isJocaPersonEntryOf,
  type JocaPersonListEdit,
  joinJocaPersonEntries,
  missingJocaPersonEntries,
  nextJocaPersonEntry,
} from "@t3tools/shared/jocaPessoa";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSettings from "../../serverSettings.ts";

const unavailable = (cause: unknown) =>
  new JocaPersonSettingsError({
    detail: "This machine could not read or save its settings.",
    cause,
  });

const isKnown = (key: string, entry: JocaPersonEntry) =>
  isJocaPersonEntryOf(key, entry) &&
  (entry.value === null || Option.isSome(decodeJocaPersonText(key, entry.value)));

/** Joins each choice with this machine's, and answers with what it holds. */
export const putPersonEntries = Effect.fn("JocaPreferencias.put")(function* (
  incoming: JocaPersonEntries,
) {
  const settings = yield* ServerSettings.ServerSettingsService;
  const known = Object.fromEntries(
    Object.entries(incoming).filter(([key, entry]) => isKnown(key, entry)),
  );
  const refused = Object.keys(incoming).filter((key) => known[key] === undefined);
  const { jocaPerson: current } = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
  const { jocaPerson: entries } =
    Object.keys(missingJocaPersonEntries(known, current)).length === 0
      ? { jocaPerson: current }
      : yield* settings
          .updatePersonEntries((held) => joinJocaPersonEntries([held, known]))
          .pipe(Effect.mapError(unavailable));
  return { entries, refused } satisfies JocaPersonSettingsPutResult;
});

/** A change made here, always newer than what this machine held. `null` goes back to the start. */
export const changePersonSettings = Effect.fn("JocaPreferencias.change")(function* (
  values: ReadonlyMap<string, unknown>,
  /** Worked out on what is held at that moment, so two chats adding at once both stay. */
  edits: ReadonlyMap<string, JocaPersonListEdit> = new Map(),
) {
  const settings = yield* ServerSettings.ServerSettingsService;
  const updatedAt = DateTime.formatIso(yield* DateTime.now);
  const saved = yield* settings
    .updatePersonEntries((held) => ({
      ...held,
      ...Object.fromEntries(
        [
          ...values,
          ...[...edits].flatMap(([key, edit]): Array<readonly [string, unknown]> => {
            const next = editJocaPersonList(key, jocaPersonValue(held, key), edit)?.value;
            return next === undefined || jocaPersonValueProblem(key, next) !== null
              ? []
              : [[key, next]];
          }),
        ].map(([key, value]) => [
          key,
          nextJocaPersonEntry(
            key,
            held[key],
            value ?? jocaPersonSetting(key)?.defaultValue,
            updatedAt,
          ),
        ]),
      ),
    }))
    .pipe(Effect.mapError(unavailable));
  return saved.jocaPerson;
});
