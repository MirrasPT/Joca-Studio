/**
 * What each choice is out of the box: its key, type, value and where it lives. An area that adds one
 * of these to its own settings takes it from here, so there is one starting value per key.
 */
import * as Schema from "effect/Schema";

import { AssistantId, EnvironmentId, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { JocaCloseAction, JocaQuietException, JocaQuietHours } from "./jocaAvisos.ts";
import { JocaMonthlyBudget } from "./jocaGasto.ts";
import { KeybindingShortcut } from "./keybindings.ts";
import { JOCA_TRANSLATOR_INSTRUCTIONS_MAX, JocaTranslatorTerms } from "./jocaTradutorTermos.ts";
import { ModelSelection } from "./modelSelection.ts";

/** Who owns the value: the person, this device, the machine, a project, a chat or an assistant. */
export type JocaSettingOriginScope =
  | "person"
  | "device"
  | "machine"
  | "project"
  | "thread"
  | "assistant";

export interface JocaSettingOrigin<
  S extends Schema.Codec<unknown> = Schema.Codec<unknown>,
  Scope extends JocaSettingOriginScope = JocaSettingOriginScope,
> {
  /** The area that builds the piece and registers its section. */
  readonly area: string;
  readonly scope: Scope;
  readonly schema: S;
  readonly defaultValue: S["Type"];
}

const origin = <S extends Schema.Codec<unknown>, const Scope extends JocaSettingOriginScope>(
  area: string,
  scope: Scope,
  schema: S,
  defaultValue: S["Type"],
): JocaSettingOrigin<S, Scope> => ({ area, scope, schema, defaultValue });

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));
const NaturalInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const OptionalShortcut = Schema.NullOr(KeybindingShortcut);
/** `"fast"` picks a quick model on the machine that does the work. */
const FastOrModel = Schema.Union([Schema.Literal("fast"), ModelSelection]);
const TranslatorMode = Schema.Literals(["auto", "button", "off"]);

export const JOCA_SETTING_ORIGINS = {
  jocaGlobalVoiceShortcut: origin("vozFora", "device", OptionalShortcut, {
    key: " ",
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    modKey: false,
  }),
  /** `null` is a connected computer, and a server only when there is no computer. */
  jocaMobileTranscriber: origin("audio", "person", Schema.NullOr(EnvironmentId), null),
  jocaCleanupEnabled: origin("audio", "person", Schema.Boolean, true),
  jocaCleanupModel: origin("audio", "person", FastOrModel, "fast"),
  jocaTranslatorMode: origin("tradutor", "person", TranslatorMode, "auto"),
  jocaTranslatorOverride: origin("tradutor", "thread", Schema.NullOr(TranslatorMode), null),
  jocaTranslatorModel: origin("tradutor", "person", FastOrModel, "fast"),
  jocaTranslatorExplanations: origin(
    "tradutor",
    "person",
    Schema.Literals(["new", "all", "none"]),
    "new",
  ),
  jocaTranslatorDetail: origin("tradutor", "person", Schema.Literals(["short", "long"]), "short"),
  /** How the person wants requests put, in their own words. */
  jocaTranslatorInstructions: origin(
    "tradutor",
    "person",
    Schema.String.check(Schema.isMaxLength(JOCA_TRANSLATOR_INSTRUCTIONS_MAX)),
    "",
  ),
  jocaTranslatorTerms: origin("tradutor", "person", JocaTranslatorTerms, []),
  jocaVoiceScreenshots: origin(
    "ecra",
    "device",
    Schema.Literals(["ask", "none", "one", "interval", "change"]),
    "ask",
  ),
  jocaVoiceScreenshotIntervalSec: origin("ecra", "device", PositiveInt, 5),
  jocaVoiceScreenshotMax: origin("ecra", "device", PositiveInt, 6),
  jocaVoiceExcludedApps: origin("ecra", "device", Schema.Array(Schema.String), []),
  jocaScreenPreparation: origin(
    "ecra",
    "person",
    Schema.Literals(["gemini-if-connected", "antigravity", "local"]),
    "gemini-if-connected",
  ),
  jocaScreenRecordShortcut: origin("ecra", "device", OptionalShortcut, null),
  jocaScreenMarkShortcut: origin("ecra", "device", OptionalShortcut, null),
  /** Days; 0 keeps nothing. */
  jocaVoiceHistoryDays: origin("vozFora", "device", NaturalInt, 30),
  jocaVoiceHistoryLimitMb: origin("vozFora", "device", PositiveInt, 1024),
  jocaLiveVoice: origin("live", "person", Schema.Literals(["local", "online"]), "local"),
  jocaLiveVoiceModelId: origin("live", "device", Schema.NullOr(Schema.String), null),
  /** Read only: what an assistant may do is granted one by one, never here. */
  jocaAssistantPermissionPolicy: origin("assistentes", "assistant", Schema.Literal("ask"), "ask"),
  jocaProtectedBranches: origin(
    "github",
    "project",
    Schema.Array(TrimmedNonEmptyString).check(Schema.isMinLength(1)),
    ["main"],
  ),
  /** `null` is the computer the app was installed on. Changing it moves the vault. */
  jocaVaultHost: origin("cofre", "machine", Schema.NullOr(EnvironmentId), null),
  jocaCloseAction: origin("avisos", "device", JocaCloseAction, "background"),
  jocaStartHidden: origin("vozFora", "device", Schema.Boolean, false),
  jocaQuietHours: origin("avisos", "person", Schema.NullOr(JocaQuietHours), null),
  /** Where the person is, kept by the app they use. `null`: the zone of the machine that warns. */
  jocaQuietTimeZone: origin("avisos", "person", Schema.NullOr(Schema.String), null),
  jocaQuietExceptions: origin("avisos", "person", Schema.Array(JocaQuietException), [
    "alarm",
    "needsYou",
    "payment",
  ]),
  jocaMutedProjects: origin("avisos", "person", Schema.Array(ProjectId), []),
  jocaMutedAssistants: origin("avisos", "person", Schema.Array(AssistantId), []),
  jocaMonthlyBudget: origin("gasto", "person", Schema.NullOr(JocaMonthlyBudget), null),
  /** Fast, cheap model used for small background tasks (titles, cleanup, translation, decisions). */
  jocaFastModel: origin("gasto", "person", Schema.NullOr(ModelSelection), null),
} as const;

export type JocaSettingOriginKey = keyof typeof JOCA_SETTING_ORIGINS;

/** Shortcuts all show in the one list in General, wherever their area registers them. */
export const isJocaShortcutKey = (key: string): boolean =>
  Object.hasOwn(JOCA_SETTING_ORIGINS, key) &&
  JOCA_SETTING_ORIGINS[key as JocaSettingOriginKey].schema === OptionalShortcut;
