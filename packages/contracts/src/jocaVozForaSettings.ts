import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { JOCA_SETTING_ORIGINS as origin } from "./jocaOrigem.ts";

const {
  jocaGlobalVoiceShortcut,
  jocaVoiceHistoryDays,
  jocaVoiceHistoryLimitMb,
  jocaVoiceScreenshots,
  jocaVoiceScreenshotIntervalSec,
  jocaVoiceScreenshotMax,
  jocaVoiceExcludedApps,
} = origin;

export const clientFields = {
  jocaGlobalVoiceShortcut: jocaGlobalVoiceShortcut.schema.pipe(
    Schema.withDecodingDefault(Effect.succeed(jocaGlobalVoiceShortcut.defaultValue)),
  ),
  jocaVoiceHistoryDays: jocaVoiceHistoryDays.schema.pipe(
    Schema.withDecodingDefault(Effect.succeed(jocaVoiceHistoryDays.defaultValue)),
  ),
  jocaVoiceHistoryLimitMb: jocaVoiceHistoryLimitMb.schema.pipe(
    Schema.withDecodingDefault(Effect.succeed(jocaVoiceHistoryLimitMb.defaultValue)),
  ),
  jocaVoiceScreenshots: jocaVoiceScreenshots.schema.pipe(
    Schema.withDecodingDefault(Effect.succeed(jocaVoiceScreenshots.defaultValue)),
  ),
  jocaVoiceScreenshotIntervalSec: jocaVoiceScreenshotIntervalSec.schema.pipe(
    Schema.withDecodingDefault(Effect.succeed(jocaVoiceScreenshotIntervalSec.defaultValue)),
  ),
  jocaVoiceScreenshotMax: jocaVoiceScreenshotMax.schema.pipe(
    Schema.withDecodingDefault(Effect.succeed(jocaVoiceScreenshotMax.defaultValue)),
  ),
  jocaVoiceExcludedApps: jocaVoiceExcludedApps.schema.pipe(
    Schema.withDecodingDefault(Effect.succeed(jocaVoiceExcludedApps.defaultValue)),
  ),
  jocaVoiceStyles: Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(1000))).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
};

export const serverFields = {};
export const patchFields = {};
export const projectFields = {};
