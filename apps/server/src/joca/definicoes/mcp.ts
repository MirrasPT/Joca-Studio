import {
  decodeJocaTalkMachineValue,
  DEFAULT_SERVER_SETTINGS,
  isJocaTalkMachineKey,
  JOCA_TALK_ENTRIES,
  JOCA_TALK_GLOBAL_VOICE_SHORTCUT,
  JOCA_TALK_MACHINE_ENTRIES,
  JOCA_TALK_VOICE_SHORTCUT,
  type JocaTalkMachineKey,
  jocaPersonSetting,
  jocaPersonValue,
  jocaPersonValueProblem,
  JocaPersonSettingsError,
  JocaSettingsReadInput,
  JocaSettingsReadResult,
  JocaSettingsUpdateInput,
  JocaSettingsUpdateResult,
  OrchestratorMcpFailure,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { editJocaPersonList, type JocaPersonListEdit } from "@t3tools/shared/jocaPessoa";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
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
    "The Joca Studio settings you may change, with value and default. `query` filters by words. `thisMachineOnly`: it changes only on this machine.",
  parameters: JocaSettingsReadInput,
  success: JocaSettingsReadResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmChatsDoDono);

const JocaSettingsUpdateTool = Tool.make("joca_settings_update", {
  ...shared,
  description:
    "Change Joca Studio settings only when the user asks. Take keys from joca_settings_read; `value: null` restores the default. In a list, `add` (same name replaces) and `remove` (names) leave the other items alone. One change needs no request: when the user explains or corrects what they call something, add it to jocaTranslatorTerms. Then tell the user before and after.",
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

const about = new Map<string, string>([...JOCA_TALK_ENTRIES, ...JOCA_TALK_MACHINE_ENTRIES]);
const SHORTCUTS: ReadonlySet<string> = new Set([
  JOCA_TALK_VOICE_SHORTCUT,
  JOCA_TALK_GLOBAL_VOICE_SHORTCUT,
]);

/** Free text that goes to a model in every chat, so a chat that asks before acting cannot set it. */
const TEXT_FOR_MODELS: ReadonlySet<string> = new Set([
  "jocaTranslatorInstructions",
  "speechPostProcessingPrompt",
]);

/** `idleCompaction` starts unset, which acts as `onReturn`; the rest have a value from the start. */
const machineDefault = (key: JocaTalkMachineKey) =>
  key === "idleCompaction" ? "onReturn" : (DEFAULT_SERVER_SETTINGS[key] ?? null);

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
    const held = settings.getSettings.pipe(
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
          const machine = yield* held;
          const entries = machine.jocaPerson;
          const voiceShortcut = yield* withShortcuts(readVoiceShortcut);
          const words = plain(query).split(/\s+/).filter(Boolean);
          const matches = ([key, text]: readonly [string, string]) =>
            words.every((word) => plain(`${key} ${text}`).includes(word));
          const found = JOCA_TALK_ENTRIES.filter(matches);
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
            settings: [
              ...found.map(([key, text]) => ({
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
              ...JOCA_TALK_MACHINE_ENTRIES.filter(matches).map(([key, text]) => ({
                key,
                about: text,
                value: machine[key] ?? null,
                default: machineDefault(key),
                thisMachineOnly: true,
              })),
            ],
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
          const edits = new Map<string, JocaPersonListEdit>();
          const machineBefore = yield* held;
          const entries = machineBefore.jocaPerson;
          const changesMachine = new Set<string>();
          const patch: ServerSettingsPatch = {};
          for (const { key, value, add, remove } of changes) {
            if (!about.has(key)) {
              return yield* invalid(
                `"${key}" cannot be changed from a chat. The user changes it in Settings. joca_settings_read lists what you can change.`,
              );
            }
            if (values.has(key) || edits.has(key) || changesMachine.has(key)) {
              return yield* invalid(`"${key}" appears twice.`);
            }
            const editing = add !== undefined || remove !== undefined;
            if (editing === (value !== undefined)) {
              return yield* invalid(`"${key}" takes either \`value\`, or \`add\` and \`remove\`.`);
            }
            if (isJocaTalkMachineKey(key)) {
              if (editing) {
                return yield* invalid(`"${key}" takes its whole \`value\`.`);
              }
              const decoded = decodeJocaTalkMachineValue(
                key,
                value === null ? machineDefault(key) : value,
              );
              if (Result.isFailure(decoded)) {
                return yield* invalid(
                  `"${key}" does not accept that value. ${decoded.failure.message}`.slice(0, 600),
                );
              }
              Object.assign(patch, decoded.success);
              changesMachine.add(key);
              continue;
            }
            if (editing) {
              const wrong = add === undefined ? null : jocaPersonValueProblem(key, add);
              const edit =
                wrong === null
                  ? editJocaPersonList(key, jocaPersonValue(entries, key), { add, remove })
                  : null;
              const reason =
                wrong ??
                (edit === null
                  ? "It is not a list."
                  : edit.unknown.length > 0
                    ? `It does not have: ${edit.unknown.join(", ")}.`
                    : jocaPersonValueProblem(key, edit.value));
              if (reason !== null) {
                return yield* invalid(
                  `"${key}" does not accept that change. ${reason}`.slice(0, 600),
                );
              }
              edits.set(key, { add, remove });
              continue;
            }
            const problem =
              value === null || SHORTCUTS.has(key) ? null : jocaPersonValueProblem(key, value);
            if (problem !== null) {
              return yield* invalid(
                `"${key}" does not accept that value. ${problem}`.slice(0, 600),
              );
            }
            values.set(key, value);
          }
          if (changesMachine.size > 0 || changes.some(({ key }) => TEXT_FOR_MODELS.has(key))) {
            yield* McpToolAccess.environmentWriter;
          }
          const before = entries;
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
          const saveMachine = (next: ServerSettingsPatch) =>
            settings.updateSettings(next).pipe(
              Effect.mapError(
                (cause) =>
                  new JocaPersonSettingsError({
                    detail: "This machine could not save its settings.",
                    cause,
                  }),
              ),
            );
          const machineAfter =
            changesMachine.size === 0
              ? machineBefore
              : yield* saveMachine(patch).pipe(Effect.catch(devolver("")));
          const after =
            values.size === 0 && edits.size === 0
              ? before
              : yield* changePersonSettings(values, edits).pipe(
                  withSettings,
                  // The request happens whole or not at all, so the machine's go back too.
                  Effect.tapError(() =>
                    changesMachine.size === 0
                      ? Effect.void
                      : saveMachine(
                          Object.fromEntries(
                            Object.keys(patch).map((key) => [
                              key,
                              machineBefore[key as JocaTalkMachineKey],
                            ]),
                          ),
                        ).pipe(Effect.ignore({ log: true })),
                  ),
                  Effect.catch(devolver("")),
                );
          /** Of a list that was edited, only the items the edit named: the whole one can be long. */
          const shown = (from: typeof before, key: string) => {
            const value = jocaPersonValue(from, key);
            const edit = edits.get(key);
            return edit === undefined ? value : editJocaPersonList(key, value, edit)?.before;
          };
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
                  : isJocaTalkMachineKey(key)
                    ? { before: machineBefore[key] ?? null, after: machineAfter[key] ?? null }
                    : { before: shown(before, key), after: shown(after, key) }),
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
