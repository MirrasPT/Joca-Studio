import {
  JOCA_TALK_ENTRIES,
  JOCA_TALK_GLOBAL_VOICE_SHORTCUT,
  JOCA_TALK_VOICE_SHORTCUT,
  jocaPersonSetting,
  jocaPersonValue,
  jocaPersonValueProblem,
  JocaPersonSettingsError,
  JocaSettingsReadInput,
  JocaSettingsReadResult,
  JocaSettingsUpdateInput,
  JocaSettingsUpdateResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as Keybindings from "../../keybindings.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { eChatDoDono, soEmChatsDoDono } from "../assistente/rotinas/ferramenta.ts";
import {
  changeGlobalVoiceShortcut,
  changeVoiceShortcut,
  DEFAULT_GLOBAL_VOICE_SHORTCUT,
  DEFAULT_VOICE_SHORTCUT,
  readGlobalVoiceShortcut,
  readVoiceShortcut,
} from "./atalhoDaVoz.ts";
import * as JocaAtalhoGlobal from "./JocaAtalhoGlobal.ts";
import { changePersonSettings } from "./preferencias.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

const JocaSettingsReadTool = Tool.make("joca_settings_read", {
  ...shared,
  description:
    "The user's app preferences you may change, with value and default. `query` filters by words.",
  parameters: JocaSettingsReadInput,
  success: JocaSettingsReadResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmChatsDoDono);

const JocaSettingsUpdateTool = Tool.make("joca_settings_update", {
  ...shared,
  description:
    "Change app preferences only when the user asks. Take keys from joca_settings_read; `null` restores the default. Then tell the user before and after.",
  parameters: JocaSettingsUpdateInput,
  success: JocaSettingsUpdateResult,
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmChatsDoDono);

export const toolkit = Toolkit.make(JocaSettingsReadTool, JocaSettingsUpdateTool);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const unavailable = (error: { readonly message: string }) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });

const ownersChat = McpInvocationContext.McpInvocationContext.pipe(
  Effect.filterOrFail(
    eChatDoDono,
    () =>
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "Preferences change only from the owner's own chats.",
      }),
  ),
);

const about = new Map(JOCA_TALK_ENTRIES);
const SHORTCUTS: ReadonlySet<string> = new Set([
  JOCA_TALK_VOICE_SHORTCUT,
  JOCA_TALK_GLOBAL_VOICE_SHORTCUT,
]);

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const keybindings = yield* Effect.serviceOption(Keybindings.Keybindings);
    const withSettings = Effect.provideService(ServerSettings.ServerSettingsService, settings);
    const withShortcuts = <A, E>(
      effect: Effect.Effect<A, E, Keybindings.Keybindings>,
    ): Effect.Effect<A, E | JocaPersonSettingsError> =>
      Option.isNone(keybindings)
        ? Effect.fail(
            new JocaPersonSettingsError({ detail: "This machine has no keyboard shortcuts." }),
          )
        : effect.pipe(Effect.provideService(Keybindings.Keybindings, keybindings.value));
    const computer = yield* Effect.serviceOption(JocaAtalhoGlobal.JocaAtalhoGlobal);
    const onComputer = <A, E>(
      effect: Effect.Effect<A, E, JocaAtalhoGlobal.JocaAtalhoGlobal>,
    ): Effect.Effect<A, E | JocaPersonSettingsError> =>
      Option.isNone(computer)
        ? Effect.fail(
            new JocaPersonSettingsError({ detail: "This machine cannot reach the app's keys." }),
          )
        : effect.pipe(Effect.provideService(JocaAtalhoGlobal.JocaAtalhoGlobal, computer.value));
    const person = settings.getSettings.pipe(
      Effect.map((current) => current.jocaPerson),
      Effect.mapError(
        (cause) =>
          new JocaPersonSettingsError({
            detail: "This machine could not read its settings.",
            cause,
          }),
      ),
    );

    return {
      joca_settings_read: McpToolAccess.reads(({ query = "" }) =>
        Effect.gen(function* () {
          yield* ownersChat;
          const entries = yield* person;
          const voiceShortcut = yield* withShortcuts(readVoiceShortcut);
          const words = plain(query).split(/\s+/).filter(Boolean);
          const found = JOCA_TALK_ENTRIES.filter(([key, text]) =>
            words.every((word) => plain(`${key} ${text}`).includes(word)),
          );
          // The rest of the list is worth reading even with the app closed on this computer.
          const global = found.some(([key]) => key === JOCA_TALK_GLOBAL_VOICE_SHORTCUT)
            ? yield* onComputer(readGlobalVoiceShortcut).pipe(
                Effect.map((value) => ({ value })),
                Effect.catchTags({
                  JocaPersonSettingsError: ({ message }) =>
                    Effect.succeed({ value: null, problem: message }),
                }),
              )
            : { value: null };
          return {
            settings: found.map(([key, text]) => ({
              key,
              about: text,
              ...(key === JOCA_TALK_VOICE_SHORTCUT
                ? { value: voiceShortcut, default: DEFAULT_VOICE_SHORTCUT }
                : key === JOCA_TALK_GLOBAL_VOICE_SHORTCUT
                  ? { ...global, default: DEFAULT_GLOBAL_VOICE_SHORTCUT }
                  : {
                      value: jocaPersonValue(entries, key),
                      default: jocaPersonSetting(key)?.defaultValue,
                    }),
            })),
          };
        }).pipe(
          Effect.catchTags({
            JocaPersonSettingsError: (error) => Effect.fail(unavailable(error)),
          }),
        ),
      ),
      joca_settings_update: McpToolAccess.writes(({ changes }) =>
        Effect.gen(function* () {
          yield* ownersChat;
          const values = new Map<string, unknown>();
          // Every change is checked before the first is made: a request happens whole or not at all.
          for (const { key, value } of changes) {
            if (!about.has(key)) {
              return yield* invalid(
                `"${key}" cannot be changed from a chat. The user changes it in Settings. joca_settings_read lists what you can change.`,
              );
            }
            if (values.has(key)) return yield* invalid(`"${key}" appears twice.`);
            const problem =
              value === null || SHORTCUTS.has(key) ? null : jocaPersonValueProblem(key, value);
            if (problem !== null) {
              return yield* invalid(
                `"${key}" does not accept that value. ${problem}`.slice(0, 600),
              );
            }
            values.set(key, value);
          }
          const before = yield* person;
          // The computer may refuse keys, so it answers before anything else is written.
          const globalShortcut = values.get(JOCA_TALK_GLOBAL_VOICE_SHORTCUT);
          const onDesk = values.delete(JOCA_TALK_GLOBAL_VOICE_SHORTCUT)
            ? yield* onComputer(changeGlobalVoiceShortcut(globalShortcut))
            : null;
          const globalChange = onDesk?.change ?? null;
          if (globalChange?.problem !== undefined && changes.length > 1) {
            return yield* invalid(
              `Nothing changed. "${JOCA_TALK_GLOBAL_VOICE_SHORTCUT}" is still ${globalChange.after ?? "off"}. ${globalChange.problem}`,
            );
          }
          /** The computer already has the new keys: what fails after takes them back. */
          const devolver =
            (nothing: string) =>
            <E extends { readonly message: string }>(error: E) =>
              onDesk === null
                ? Effect.fail(error)
                : onDesk.undo.pipe(
                    Effect.flatMap((undone) =>
                      Effect.fail(
                        new JocaPersonSettingsError({
                          detail: undone
                            ? `${nothing}${error.message} "${JOCA_TALK_GLOBAL_VOICE_SHORTCUT}" went back to ${onDesk.change.before ?? "off"}.`
                            : `${error.message} "${JOCA_TALK_GLOBAL_VOICE_SHORTCUT}" is now ${onDesk.change.after ?? "off"}: the computer did not take the earlier keys back.`,
                          cause: error,
                        }),
                      ),
                    ),
                  );
          const shortcut = values.get(JOCA_TALK_VOICE_SHORTCUT);
          const shortcutChange = values.delete(JOCA_TALK_VOICE_SHORTCUT)
            ? yield* withShortcuts(changeVoiceShortcut(shortcut ?? DEFAULT_VOICE_SHORTCUT)).pipe(
                Effect.catch(devolver("Nothing changed. ")),
              )
            : null;
          const after =
            values.size === 0
              ? before
              : yield* changePersonSettings(values).pipe(withSettings, Effect.catch(devolver("")));
          return {
            changed: changes.map(({ key }) => ({
              key,
              about: about.get(key) ?? key,
              ...(key === JOCA_TALK_VOICE_SHORTCUT && shortcutChange !== null
                ? {
                    before: shortcutChange.before,
                    after: shortcutChange.after,
                    ...(shortcutChange.conflicts.length > 0
                      ? { conflicts: shortcutChange.conflicts }
                      : {}),
                  }
                : key === JOCA_TALK_GLOBAL_VOICE_SHORTCUT && globalChange !== null
                  ? globalChange
                  : { before: jocaPersonValue(before, key), after: jocaPersonValue(after, key) }),
            })),
          };
        }).pipe(
          Effect.catchTags({
            JocaPersonSettingsError: (error) => Effect.fail(unavailable(error)),
          }),
        ),
      ),
    };
  }),
);
