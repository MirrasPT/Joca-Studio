/**
 * The choices that follow the person between machines. Every machine keeps all of them, each with its
 * own version, and the apps carry the newest from one machine to the next. Never put here a
 * credential, a permission or a consent: those are given on each machine.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { canonicalizeJson } from "./canonicalDigest.ts";
import { JOCA_MAIN_BRANCHES_PREFIX, JocaMainBranches } from "./jocaGithubSettings.ts";
import { JOCA_SETTING_ORIGINS } from "./jocaOrigem.ts";
import { JocaPersonEntries } from "./jocaPreferenciasSettings.ts";
import { BrowserSearchEngine, ClientSettingsSchema, DEFAULT_CLIENT_SETTINGS } from "./settings.ts";

export {
  JOCA_PERSON_VALUE_MAX,
  JocaPersonEntries,
  JocaPersonEntry,
} from "./jocaPreferenciasSettings.ts";
export {
  isJocaShortcutKey,
  JOCA_SETTING_ORIGINS,
  type JocaSettingOrigin,
  type JocaSettingOriginKey,
  type JocaSettingOriginScope,
} from "./jocaOrigem.ts";

/**
 * This device's settings that describe the person and not the device, so they follow them. Shortcuts,
 * microphones, installed models, screen sizes, captures and consents stay where they are, and so does
 * an address the person typed, which can carry a key or a password.
 */
export const JOCA_PORTABLE_CLIENT_KEYS = [
  "appearanceContrast",
  "browserSearchEngine",
  "chatWidth",
  "composerRichTextEnabled",
  "confirmTerminalClose",
  "confirmThreadArchive",
  "confirmThreadDelete",
  "confirmThreadUnpin",
  "diffColorScheme",
  "diffFilesCollapsed",
  "diffIgnoreWhitespace",
  "diffLayout",
  "effortDisplay",
  "followUpBehavior",
  "fontFamilyCode",
  "fontFamilyComposer",
  "fontFamilySans",
  "fontFamilyTerminal",
  "language",
  "mathRenderingEnabled",
  "notificationsOnlyWhenNeeded",
  "openThreadsAtLastUserMessage",
  "screenReaderAnnouncements",
  "sendShortcut",
  "showSkillsInSlashMenu",
  "sidebarProjectSortOrder",
  "sidebarThreadGroupTint",
  "sidebarThreadSortOrder",
  "speechCorrectionWord",
  "speechCustomWords",
  "speechLanguage",
  "speechPostProcessingPrompt",
  "speechRemoveFillerWords",
  "speechSilenceFiltering",
  "speechTranslateToEnglish",
  "timestampFormat",
  "toolCallVisibility",
  "usageLimitsShowUsed",
  "wordWrap",
] as const satisfies ReadonlyArray<keyof typeof ClientSettingsSchema.fields>;
export type JocaPortableClientKey = (typeof JOCA_PORTABLE_CLIENT_KEYS)[number];

type Origins = typeof JOCA_SETTING_ORIGINS;
export type JocaPersonOnlyKey = {
  [Key in keyof Origins]: Origins[Key]["scope"] extends "person" ? Key : never;
}[keyof Origins];

/** Values that live only here, with no copy in the device's settings. */
export type JocaPersonSettings = {
  readonly [Key in JocaPersonOnlyKey]: Origins[Key]["defaultValue"];
};
export type JocaPersonKey = JocaPersonOnlyKey | JocaPortableClientKey;

interface PersonSetting {
  readonly schema: Schema.Codec<unknown, unknown>;
  readonly defaultValue: unknown;
}

/** A search address of their own stays on the device, so choosing it stays there too. */
const CarriedSearchEngine = BrowserSearchEngine.check(
  Schema.makeFilter((engine) => engine !== "custom" || "This search engine stays on its device."),
);

const PERSON_SETTINGS: ReadonlyMap<string, PersonSetting> = new Map<string, PersonSetting>([
  ...Object.entries(JOCA_SETTING_ORIGINS)
    .filter(([, { scope }]) => scope === "person")
    .map(([key, { schema, defaultValue }]) => [key, { schema, defaultValue }] as const),
  ...JOCA_PORTABLE_CLIENT_KEYS.map(
    (key) =>
      [
        key,
        {
          schema: (key === "browserSearchEngine"
            ? CarriedSearchEngine
            : Schema.toType(ClientSettingsSchema.fields[key])) as unknown as Schema.Codec<
            unknown,
            unknown
          >,
          defaultValue: DEFAULT_CLIENT_SETTINGS[key],
        },
      ] as const,
  ),
]);

const MAIN_BRANCHES: PersonSetting = {
  schema: JocaMainBranches,
  defaultValue: { protect: [], release: [] },
};

export const jocaPersonSetting = (key: string): PersonSetting | undefined =>
  PERSON_SETTINGS.get(key) ??
  (key.startsWith(JOCA_MAIN_BRANCHES_PREFIX) ? MAIN_BRANCHES : undefined);

/** Two devices write the same value as the same text, so equal values never look like a change. */
export const jocaPersonValueText = (value: unknown): string => canonicalizeJson(value);

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** The stored value, or `none` for a key or a value this version does not know. */
export function decodeJocaPersonText(key: string, text: string): Option.Option<unknown> {
  const setting = jocaPersonSetting(key);
  if (setting === undefined) return Option.none();
  return Option.flatMap(decodeJson(text), Schema.decodeOption(setting.schema));
}

/** Why a value cannot be this choice, or `null` when it can. */
export function jocaPersonValueProblem(key: string, value: unknown): string | null {
  const setting = jocaPersonSetting(key);
  if (setting === undefined) return "This choice does not exist.";
  // oxlint-disable-next-line t3code/no-inline-schema-compile -- the schema depends on the key
  const decoded = Schema.decodeExit(setting.schema)(value);
  return decoded._tag === "Failure" ? String(decoded.cause) : null;
}

/** What the person chose, or the starting value when they chose nothing this version can read. */
export function jocaPersonValue(entries: JocaPersonEntries, key: string): unknown {
  const text = entries[key]?.value ?? null;
  const fallback = jocaPersonSetting(key)?.defaultValue;
  return text === null
    ? fallback
    : Option.getOrElse(decodeJocaPersonText(key, text), () => fallback);
}

const PERSON_ONLY_KEYS = Object.keys(JOCA_SETTING_ORIGINS).filter(
  (key) => JOCA_SETTING_ORIGINS[key as keyof Origins].scope === "person",
);

export function jocaPersonSettings(entries: JocaPersonEntries): JocaPersonSettings {
  return Object.fromEntries(
    PERSON_ONLY_KEYS.map((key) => [key, jocaPersonValue(entries, key)]),
  ) as unknown as JocaPersonSettings;
}

export const JocaPersonSettingsPutInput = Schema.Struct({ entries: JocaPersonEntries });
export type JocaPersonSettingsPutInput = typeof JocaPersonSettingsPutInput.Type;

export const JocaPersonSettingsPutResult = Schema.Struct({
  /** Everything this machine holds after the change. */
  entries: JocaPersonEntries,
  /** Keys or values this machine does not know, usually because its version is older. */
  refused: Schema.Array(Schema.String),
});
export type JocaPersonSettingsPutResult = typeof JocaPersonSettingsPutResult.Type;

export class JocaPersonSettingsError extends Schema.TaggedError<JocaPersonSettingsError>()(
  "JocaPersonSettingsError",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.detail;
  }
}
