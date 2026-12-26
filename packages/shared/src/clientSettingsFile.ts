import { type ClientSettings, ClientSettingsSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fromLenientJson } from "./schemaJson.ts";

/** The desktop app keeps its client settings in this file in its state directory. */
export const CLIENT_SETTINGS_FILE_NAME = "client-settings.json";

/**
 * What to save when a window changed some settings. Several windows keep their own copy, so only
 * what this one changed goes over the saved file: the rest of its copy may already be old.
 */
export const withChangedClientSettings = (
  saved: ClientSettings | null,
  settings: ClientSettings,
  changed: ReadonlyArray<string> | undefined,
): ClientSettings =>
  saved === null || changed === undefined
    ? settings
    : {
        ...saved,
        ...Object.fromEntries(
          changed.map((key) => [key, settings[key as keyof ClientSettings]] as const),
        ),
      };

const decodeClientSettingsDocument = Schema.decodeEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeClientSettingsValue = Schema.decodeUnknownEffect(ClientSettingsSchema);

/** Decodes the file's `{ settings: {...} }` document or its flat legacy shape. */
export const decodeClientSettingsJson = Effect.fnUntraced(function* (raw: string) {
  const document = yield* decodeClientSettingsDocument(raw);
  // Select the shape before validation so invalid legacy settings cannot become defaults.
  return yield* decodeClientSettingsValue(
    Object.hasOwn(document, "settings") ? document.settings : document,
  );
});
