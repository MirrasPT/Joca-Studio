import {
  canonicalJsonDigest,
  CommandId,
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  type JocaAudioCleanupContext,
  type JocaAudioTarget,
  type JocaCorrection,
  type JocaCorrectionForget,
  type JocaPreparedRequest,
  type JocaRequestCorrect,
  type JocaTranslatorOverride,
  type JocaTranslatorPreferences,
  type JocaTranslatorMode,
  JocaTranslatorError,
  MessageId,
  ProjectId,
  type SpeechPostProcessingOptions,
  type ThreadId,
  jocaPersonSettings,
  jocaPersonValue,
  jocaTermKey as termKey,
  SPEECH_WORDS_SENT_MAX,
  type SpeechCustomWords,
} from "@t3tools/contracts";
import {
  jocaRequestText,
  jocaRequestWords,
  needsJocaTranslation,
  readJocaRequest,
} from "@t3tools/shared/jocaTradutor";
import { resolveJocaFastModelSelection } from "@t3tools/shared/jocaGasto";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { applySpeechAliases, wholeSpeechDictionary } from "../../speech/customWords.ts";
import * as SpeechPostProcessing from "../../speech/postProcessing.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { jocaChatContextForCleanup } from "../voz/chatContext.ts";
import { daPessoa } from "../assistentes/deQuemFala.ts";
import * as Assistants from "../assistentes/JocaAssistentes.ts";
import { paradaPeloTeto, TarefaDeTexto } from "../gasto/tarefa.ts";
import * as Gate from "./gate.ts";
import { interpret, protect, termsIn, translationPrompt } from "./translation.ts";

interface JocaRequest {
  readonly jobId: string;
  readonly target: JocaAudioTarget;
  readonly original: string;
  readonly locale: string;
  readonly cleanup: SpeechPostProcessingOptions | null;
  readonly mode: "auto" | "manual" | "off";
  readonly frameRefs: ReadonlyArray<string>;
  readonly alreadyTranslated: boolean;
  readonly context?: JocaAudioCleanupContext | undefined;
  readonly remoteMode?: JocaTranslatorMode | undefined;
  /** How long to try before the original goes. */
  readonly limitMs: number;
  /** Already in the chat, so it is not part of what came before it. */
  readonly messageId?: MessageId;
}
/** Holds a code, never the person's words, so it can go to the log. */
class TranslationFailure extends Schema.TaggedError<TranslationFailure>()("TranslationFailure", {
  reason: Schema.String,
}) {}
const isFailure = Schema.is(TranslationFailure);
const reasonOf = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  if (isFailure(error)) return error.reason;
  const tag = Predicate.hasProperty(error, "_tag") ? String(error._tag) : "unknown";
  return tag === "TimeoutError" ? "timeout" : tag;
};

export class JocaTranslator extends Context.Service<
  JocaTranslator,
  {
    readonly prepareJocaRequest: (input: JocaRequest) => Effect.Effect<JocaPreparedRequest>;
    readonly read: (
      threadId: ThreadId,
    ) => Effect.Effect<JocaTranslatorPreferences, JocaTranslatorError>;
    readonly set: (
      input: JocaTranslatorOverride,
    ) => Effect.Effect<JocaTranslatorPreferences, JocaTranslatorError>;
    readonly correct: (input: JocaRequestCorrect) => Effect.Effect<void, JocaTranslatorError>;
    readonly corrections: Effect.Effect<ReadonlyArray<JocaCorrection>, JocaTranslatorError>;
    readonly forget: (input: JocaCorrectionForget) => Effect.Effect<void, JocaTranslatorError>;
    readonly seen: (terms: ReadonlyArray<string>) => Effect.Effect<void, JocaTranslatorError>;
  }
>()("t3/joca/tradutor/JocaTranslator") {}

const isTranslatorError = Schema.is(JocaTranslatorError);
const unavailable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError((error) =>
      isTranslatorError(error) ? error : new JocaTranslatorError({ reason: "unavailable" }),
    ),
  );
const customInstructions = ({ speechPostProcessingPrompt: prompt }: SpeechPostProcessingOptions) =>
  prompt.mode === "custom" ? prompt.customInstructions.trim() : "";
const keepingTokens = (options: SpeechPostProcessingOptions): SpeechPostProcessingOptions => ({
  ...options,
  speechPostProcessingPrompt: {
    mode: "custom",
    customInstructions:
      (customInstructions(options) || DEFAULT_SPEECH_POST_PROCESSING_PROMPT) +
      "\n\nCopy every ⟦n⟧ token exactly, in the same order.",
  },
});
const missing = new JocaTranslatorError({ reason: "missing" });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const assistants = yield* Assistants.JocaAssistentes;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const home = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const speech = yield* SpeechPostProcessing.SpeechPostProcessing;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const generator = yield* TextGeneration.TextGeneration;
  const fs = yield* FileSystem.FileSystem;

  const assistantFor = Effect.fn("JocaTranslator.assistantFor")(function* (threadId: ThreadId) {
    const owner = yield* assistants.autoridadeDoFio(threadId);
    if (
      owner.tipo !== "assistente" ||
      !owner.assistantId ||
      (owner.environmentId && owner.environmentId !== home)
    )
      return null;
    return yield* assistants.obter(owner.assistantId);
  });
  const read = Effect.fn("JocaTranslator.read")(function* (threadId: ThreadId) {
    const [chat] = yield* sql<{
      mode: JocaTranslatorMode;
    }>`SELECT mode FROM joca_translator_chats WHERE thread_id=${threadId}`;
    const assistant = yield* assistantFor(threadId);
    const project = assistant?.projectId;
    const override = project
      ? (yield* settings.getSettings).projectSettingsOverrides[project]?.jocaTranslatorOverride
      : null;
    return {
      chat: chat?.mode ?? null,
      assistant: override ?? null,
      ...(assistant && project ? { assistantName: assistant.name } : {}),
    };
  }, unavailable);

  const set = Effect.fn("JocaTranslator.set")(function* ({
    threadId,
    scope,
    mode,
  }: JocaTranslatorOverride) {
    if (scope === "assistant") {
      const projectId = (yield* assistantFor(threadId))?.projectId;
      if (!projectId) return yield* missing;
      yield* settings.updateProjectSettingsOverrides(projectId, (current) => {
        const { jocaTranslatorOverride: _old, ...rest } = current ?? {};
        return mode === null ? rest : { ...rest, jocaTranslatorOverride: mode };
      });
    } else if (mode === null) {
      yield* sql`DELETE FROM joca_translator_chats WHERE thread_id=${threadId}`;
    } else {
      yield* sql`INSERT INTO joca_translator_chats(thread_id,mode) VALUES(${threadId},${mode})
        ON CONFLICT(thread_id) DO UPDATE SET mode=excluded.mode`;
    }
    return yield* read(threadId);
  }, unavailable);

  const correct = Effect.fn("JocaTranslator.correct")(function* ({
    threadId,
    messageId,
    index,
    correction,
  }: JocaRequestCorrect) {
    const { thread, messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageIds: [messageId],
    });
    const message = messages.find((item) => item.id === messageId && item.role === "user");
    // The correction quotes it in a turn of the person's, so only their own words may be corrected.
    // `dictated` is set by this server alone, on what a linked machine says the person dictated.
    // Imported history stays out: an import calls every «user» line the person's, agents' included.
    const own = yield* sql`SELECT 1 FROM orchestration_v2_projection_messages AS m
      WHERE m.message_id=${messageId} AND m.thread_id=${threadId}
        AND (${daPessoa(sql, sql`m.message_id`, sql`m.payload_json`)}
          OR json_extract(m.payload_json, '$.linkedSender.dictated') = 1)`;
    const point = own.length > 0 && message && readJocaRequest(message.text)?.points[index];
    if (!point) return yield* missing;
    const id = "joca-correction:" + canonicalJsonDigest([threadId, messageId, index, correction]);
    yield* threads.sendToThread({
      threadId,
      projectId: thread.projectId,
      commandId: CommandId.make(id),
      messageId: MessageId.make(id),
      text: `«${point.said}» → ${correction}`,
      attachments: [],
      mode: "auto",
      createdBy: "user",
      creationSource: "server",
    });
    yield* sql`INSERT INTO joca_translator_corrections(project_id,said_key,said,correction)
      VALUES(${thread.projectId},${termKey(point.said)},${point.said},${correction})
      ON CONFLICT(project_id,said_key) DO UPDATE
      SET said=excluded.said, correction=excluded.correction`;
  }, unavailable);

  const corrections = Effect.gen(function* () {
    const rows = yield* sql<{
      project_id: string;
      said: string;
      correction: string;
    }>`SELECT project_id,said,correction FROM joca_translator_corrections ORDER BY rowid DESC`;
    const titles = new Map<ProjectId, string | null>();
    for (const id of new Set(rows.map((row) => ProjectId.make(row.project_id)))) {
      const project = Option.getOrNull(yield* projects.getById(id));
      titles.set(id, project?.title ?? null);
      // Nothing can use what was learnt in a project that is gone.
      if (!project) yield* sql`DELETE FROM joca_translator_corrections WHERE project_id=${id}`;
    }
    return rows.flatMap(({ project_id, said, correction }) => {
      const projectId = ProjectId.make(project_id);
      const project = titles.get(projectId);
      return project ? [{ projectId, project, said, correction }] : [];
    });
  }).pipe(Effect.withSpan("JocaTranslator.corrections"), unavailable);

  const forget = Effect.fn("JocaTranslator.forget")(function* (input: JocaCorrectionForget) {
    yield* sql`DELETE FROM joca_translator_corrections
      WHERE project_id=${input.projectId} AND said_key=${termKey(input.said)}`;
  }, unavailable);

  const seen = Effect.fn("JocaTranslator.seen")(function* (terms: ReadonlyArray<string>) {
    for (const key of new Set(terms.map(termKey)))
      yield* sql`INSERT INTO joca_translator_terms(term) VALUES(${key}) ON CONFLICT DO NOTHING`;
  }, unavailable);

  const history = Effect.fn("JocaTranslator.history")(function* (
    threadId: ThreadId,
    projectId: ProjectId,
    title: string,
    messageId: MessageId | undefined,
  ) {
    const project = yield* projects.getById(projectId);
    const { projection } = yield* threads.getThreadSnapshotWindow(threadId, {
      rowLimit: 8,
      userTurnLimit: 3,
      pruneOffWindowMessages: true,
    });
    const own = projection.messages.findIndex((message) => message.id === messageId);
    return {
      project: Option.getOrNull(project)?.title,
      chat: title,
      // What was sent after this message says nothing about what it meant.
      recent: projection.messages
        .slice(0, own < 0 ? undefined : own)
        .slice(-5)
        .map((message) => ({
          role: message.role,
          text: jocaRequestWords(message.text).slice(-600),
        })),
    };
  });

  const prepareJocaRequest = Effect.fn("JocaTranslator.prepareJocaRequest")(
    function* (input: JocaRequest) {
      const { original, target, context } = input;
      const unchanged = { original, cleaned: original };
      if (input.alreadyTranslated || !original.trim() || readJocaRequest(original))
        return unchanged;
      const config = yield* settings.getSettings;
      const person = jocaPersonSettings(config.jocaPerson);
      const cleanup = person.jocaCleanupEnabled ? input.cleanup : null;
      const local =
        target.kind === "thread" && target.environmentId === home ? target.threadId : null;
      const prefs = local && input.mode !== "off" ? yield* read(local) : null;
      const mode = prefs?.chat ?? prefs?.assistant ?? input.remoteMode ?? person.jocaTranslatorMode;
      const button = input.mode === "manual";
      const wanted =
        target.kind === "thread" &&
        input.mode !== "off" &&
        mode !== "off" &&
        (button || (mode === "auto" && needsJocaTranslation(original)));
      const available = yield* providers.getProviders;
      const chosen = person.jocaTranslatorModel;
      const missingModel =
        chosen !== "fast" &&
        !available.some(
          ({ instanceId, enabled, auth }) =>
            enabled && auth.status !== "unauthenticated" && instanceId === chosen.instanceId,
        );
      // Someone who chose a model chose who reads the chat; another one never takes its place.
      if (wanted && missingModel) {
        yield* Effect.logWarning("Joca translation unavailable", { reason: "model" });
        if (!cleanup) return { ...unchanged, problem: "model" as const };
      }
      const translate = wanted && !missingModel;
      const safe = protect(original);
      if (!translate) {
        if (!cleanup) return unchanged;
        const { text } = yield* speech.process({
          options: safe.values.length ? keepingTokens(cleanup) : cleanup,
          transcript: safe.input,
          draft: context?.draft ?? { text: "", selection: { start: 0, end: 0 } },
          ...(context?.chat ? { jocaChatContext: context.chat } : {}),
        });
        return safe.kept(text) && text.trim()
          ? { original, cleaned: safe.restore(text) }
          : { ...unchanged, problem: "unavailable" as const };
      }
      const selection =
        chosen === "fast" ? resolveJocaFastModelSelection(config, available) : chosen;
      const visible = yield* jocaChatContextForCleanup(context?.chat, selection, available);
      const shell = local ? yield* threads.getThreadShell(local) : null;
      const learnt = shell
        ? yield* sql<{
            said_key: string;
            said: string;
            correction: string;
          }>`SELECT said_key,said,correction FROM joca_translator_corrections
            WHERE project_id=${shell.projectId}`
        : [];
      const normalized = termKey(original);
      const terms = yield* sql<{ term: string }>`SELECT term FROM joca_translator_terms`;
      const dictionary = cleanup
        ? wholeSpeechDictionary(cleanup.speechCustomWords, config.jocaPerson)
        : (jocaPersonValue(config.jocaPerson, "speechCustomWords") as SpeechCustomWords);
      const recent = shell
        ? yield* history(shell.id, shell.projectId, shell.title, input.messageId).pipe(
            Effect.orElseSucceed(() => undefined),
          )
        : undefined;
      const own = termsIn(original, person.jocaTranslatorTerms);
      const prompt = translationPrompt({
        text: safe.input,
        literals: safe.values,
        locale: input.locale,
        cleanup: !!cleanup,
        button,
        corrections: learnt.flatMap(({ said_key, said, correction }) =>
          normalized.includes(said_key) ? [[said, correction] as const] : [],
        ),
        terms: own,
        instructions: person.jocaTranslatorInstructions.trim(),
        detail: person.jocaTranslatorDetail,
        context: {
          recent,
          visible: visible.instructionsSuffix || undefined,
          dictionary: dictionary.length ? dictionary.slice(0, SPEECH_WORDS_SENT_MAX) : undefined,
          draft: context?.draft,
          cue: cleanup?.speechCorrectionWord,
          instructions: (cleanup && customInstructions(cleanup)) || undefined,
        },
      });
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "joca-request-" });
      const ownerAssistant = local
        ? yield* assistantFor(local).pipe(Effect.orElseSucceed(() => null))
        : null;
      const generated = yield* generator
        .generateTranscriptionPostProcessing({
          cwd,
          prompt,
          modelSelection: selection,
          jocaInlineImages: visible.images,
          jocaQuick: true,
        })
        .pipe(
          Effect.provideService(TarefaDeTexto, {
            feature: "translator",
            ...(ownerAssistant
              ? { assistantId: ownerAssistant.id, assistantName: ownerAssistant.name }
              : {}),
            ...(local ? { threadId: local } : {}),
          }),
          Effect.catchIf(paradaPeloTeto, () => Effect.succeed(null)),
        );
      // Over the monthly cap the request goes out as it was written; the cap's own notice tells why.
      if (generated === null) return unchanged;
      const { prepared, reason } = interpret({
        original,
        raw: generated.transcription,
        cleanup: cleanup ? (text) => applySpeechAliases(text, dictionary) : null,
        explanations: person.jocaTranslatorExplanations,
        terms: own,
        known: new Set([...terms, ...dictionary].map(({ term }) => termKey(term))),
      });
      // Without a dictation there is nothing else to deliver, so the person has to be told.
      if (!prepared || (reason && !cleanup))
        return yield* new TranslationFailure({ reason: reason ?? "format" });
      if (reason) yield* Effect.logWarning("Joca translation unavailable", { reason });
      return prepared.points ? { ...prepared, modelRef: selection } : prepared;
    },
    Effect.scoped,
    (effect, input) =>
      effect.pipe(
        Effect.timeout(input.limitMs),
        Effect.catchCause((cause) =>
          Effect.logWarning("Joca translation unavailable", { reason: reasonOf(cause) }).pipe(
            Effect.as({
              original: input.original,
              cleaned: input.original,
              problem: "unavailable" as const,
            }),
          ),
        ),
      ),
  );
  yield* (yield* Gate.JocaRequestGate).connect((request) =>
    prepareJocaRequest({
      jobId: request.messageId,
      target: { kind: "thread", threadId: request.threadId, environmentId: home },
      messageId: request.messageId,
      original: request.original,
      locale: request.locale,
      cleanup: null,
      mode: "auto",
      frameRefs: [],
      alreadyTranslated: false,
      limitMs: Gate.SENT_LIMIT_MS,
    }).pipe(
      Effect.map((result: JocaPreparedRequest) => ({
        text: jocaRequestText(result),
        problem: result.problem,
      })),
    ),
  );
  return JocaTranslator.of({
    prepareJocaRequest,
    read,
    set,
    correct,
    corrections,
    forget,
    seen,
  });
});
export const layer = Layer.effect(JocaTranslator, make).pipe(
  Layer.provide([Assistants.layer, SpeechPostProcessing.layer]),
);
