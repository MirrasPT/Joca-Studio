import * as Schema from "effect/Schema";
import { JOCA_SETTING_ORIGINS } from "./jocaOrigem.ts";

export const clientFields = {};
export const serverFields = {};
export const patchFields = {};
export const projectFields = {
  jocaTranslatorOverride: Schema.optionalKey(JOCA_SETTING_ORIGINS.jocaTranslatorMode.schema),
};
