import {
  type JocaAudioAction,
  type JocaAudioChanged,
  type JocaAudioCleanupContext,
  type JocaAudioDetails,
  type JocaAudioEnqueue,
  JocaAudioError,
  type JocaAudioPost,
  type JocaAudioPosted,
  jocaPersonSettings,
  type JocaAudioReadInput,
  type JocaAudioReadResult,
  type JocaAudioUpdate,
  type JocaAudioWord,
  type ThreadId,
} from "@t3tools/contracts";
import { jocaAudioWords } from "@t3tools/shared/jocaAudio";
import { resolveJocaCleanupModelSelection } from "@t3tools/shared/jocaGasto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaArquivoDoBot from "../barraChats/JocaArquivoDoBot.ts";
import { emEsperaDaReposicao } from "../copias/espera.ts";
import * as Translator from "../tradutor/JocaTranslator.ts";
import { jocaRequestText, jocaRequestWords } from "@t3tools/shared/jocaTradutor";
import * as SpeechService from "../../speech/SpeechService.ts";
import { isChatDeleted, postJocaAudio } from "./entregar.ts";
import { AudioDelivered, DELIVER_TOOL } from "./mcp.ts";
import { prepareJocaRequest } from "./prepareJocaRequest.ts";
import { makeStore } from "./store.ts";
import { AudioStepError, type AudioSteps, type Delivery, makeWorker } from "./worker.ts";

/** Records what this machine was told, transcribes it, and puts it where it was said. */
export class JocaAudio extends Context.Service<
  JocaAudio,
  {
    readonly enqueue: (input: JocaAudioEnqueue) => Effect.Effect<JocaAudioChanged, JocaAudioError>;
    readonly get: (jobId: string) => Effect.Effect<JocaAudioDetails | null, JocaAudioError>;
    readonly read: (
      input: JocaAudioReadInput,
    ) => Effect.Effect<JocaAudioReadResult, JocaAudioError>;
    readonly action: (input: JocaAudioAction) => Effect.Effect<JocaAudioChanged, JocaAudioError>;
    readonly post: (input: JocaAudioPost) => Effect.Effect<JocaAudioPosted, JocaAudioError>;
    readonly updates: Stream.Stream<JocaAudioUpdate, JocaAudioError>;
  }
>()("t3/joca/audio/JocaAudio") {}

const isJocaAudioError = Schema.is(JocaAudioError);
const reported = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isJocaAudioError(error)
        ? Effect.void
        : Effect.logError("Joca audio storage failed", { error }),
    ),
    Effect.mapError((error) =>
      isJocaAudioError(error) ? error : new JocaAudioError({ reason: "storage" }),
    ),
  );

/**
 * A client signed in there posts the words as the person's own. A machine link can only post as an
 * agent, so it is the way through when no client is open.
 */
const CLIENT_GRACE_MS = 20_000;

/** Someone dictating the old way holds the engine for one recording at most. */
const SPEECH_BUSY_SECONDS = 15 * 60;

const stepError = (cause: unknown) => new AudioStepError({ cause });

/** Under the queue's own limit; nobody is waiting at the composer. */
const PREPARE_LIMIT_MS = 45_000;

const LOCAL_MODEL = /^(?:ollama|lmstudio|llama\.cpp|local)(?:$|[/:.-])/i;

const make = Effect.gen(function* () {
  const store = yield* makeStore;
  const speech = yield* SpeechService.SpeechService;
  const translator = yield* Translator.JocaTranslator;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const botArchive = yield* JocaArquivoDoBot.JocaArquivoDoBot;
  const peers = yield* PeerMcpClient.PeerMcpClient;
  const links = yield* PeerLinks.PeerLinks;
  const settings = yield* ServerSettings.ServerSettingsService;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const localId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const contexts = new Map<string, JocaAudioCleanupContext>();

  const usableLink = (environmentId: Parameters<typeof links.get>[0]) =>
    links
      .get(environmentId)
      .pipe(
        Effect.map(
          Option.flatMap(({ access }) =>
            access === "read-only" ? Option.none() : Option.some(access),
          ),
        ),
      );

  /** A bot's chat put away by itself takes messages again, as it does for any other message. */
  const post = (audio: JocaAudioPost) =>
    botArchive
      .desarquivarSeFoiSozinho(audio.threadId)
      .pipe(Effect.andThen(postJocaAudio(threads, audio, sql)));

  const steps: AudioSteps = {
    cleansLocally: Effect.gen(function* () {
      const config = yield* settings.getSettings;
      const selection = resolveJocaCleanupModelSelection(config, yield* providers.getProviders);
      const model = jocaPersonSettings(config.jocaPerson).jocaTranslatorModel;
      return (
        LOCAL_MODEL.test(selection.model) ||
        LOCAL_MODEL.test(selection.instanceId) ||
        (model !== "fast" && (LOCAL_MODEL.test(model.model) || LOCAL_MODEL.test(model.instanceId)))
      );
    }).pipe(Effect.orElseSucceed(() => true)),
    transcribe: Effect.fn("JocaAudio.transcribe")(function* (recording, bytes) {
      let words: ReadonlyArray<JocaAudioWord> | undefined;
      const transcribe = speech.transcribe(
        bytes,
        recording.options,
        recording.encoding,
        recording.timestamps === "word"
          ? (value) => {
              words = value;
            }
          : undefined,
      );
      const original = yield* transcribe.pipe(
        Effect.catchTags({
          SpeechModelNotFoundError: ({ modelId }) =>
            speech.downloadModel(modelId).pipe(Effect.andThen(transcribe)),
        }),
        Effect.retry({
          while: (error) => error._tag === "SpeechBusyError",
          schedule: Schedule.spaced("1 second"),
          times: SPEECH_BUSY_SECONDS,
        }),
      );
      return { original, ...(words ? { words } : {}) };
    }, Effect.mapError(stepError)),
    prepare: (recording, original) =>
      prepareJocaRequest({
        jobId: recording.jobId,
        target: recording.target,
        original,
        locale: recording.options.speechLanguage,
        cleanup: recording.cleanup,
        mode: recording.intent === "send" && recording.source !== "external" ? "auto" : "off",
        remoteMode: recording.translatorMode,
        frameRefs: [],
        alreadyTranslated: false,
        limitMs: PREPARE_LIMIT_MS,
        context: contexts.get(recording.jobId),
      }).pipe(
        Effect.provideService(Translator.JocaTranslator, translator),
        Effect.flatMap((result) =>
          result.problem
            ? Effect.fail(stepError("translator"))
            : Effect.succeed(
                jocaRequestText({
                  ...result,
                  cleaned: jocaAudioWords(recording.written, result.cleaned),
                }),
              ),
        ),
      ),
    clientGrace: (target) =>
      target.kind === "thread" && target.environmentId !== localId ? CLIENT_GRACE_MS : 0,
    canDeliver: (target) =>
      target.kind !== "thread"
        ? Effect.succeed(false)
        : target.environmentId === localId
          ? Effect.succeed(true)
          : usableLink(target.environmentId).pipe(
              Effect.map(Option.isSome),
              Effect.orElseSucceed(() => false),
            ),
    deliver: Effect.fn("JocaAudio.deliver")(function* (
      recording,
      text,
    ): Effect.fn.Return<Delivery, unknown> {
      const { target, jobId, modelSelection, steer, runtimeMode, interactionMode, saidAt } =
        recording;
      if (target.kind !== "thread") return { status: "refused" };
      const { environmentId, threadId } = target;
      const audio = {
        threadId,
        text,
        jobId,
        ...(saidAt === undefined ? {} : { saidAt }),
        ...(modelSelection ? { modelSelection } : {}),
        ...(steer ? { steer } : {}),
        ...(runtimeMode ? { runtimeMode } : {}),
        ...(interactionMode ? { interactionMode } : {}),
      };
      const waiting = (
        waitingFor: Extract<Delivery, { status: "waiting" }>["waitingFor"],
        maybeSent = false,
      ): Delivery => ({ status: "waiting", waitingFor, maybeSent });
      if (environmentId === localId) {
        const posted = yield* post(audio);
        return posted.status === "busy" ? waiting("agent") : posted;
      }
      // Waiting to be sent when the copy was made: it goes once the person turns things on.
      if (yield* emEsperaDaReposicao(sql)) return waiting("agent");
      const access = yield* usableLink(environmentId);
      if (Option.isNone(access)) return waiting("link");
      const reached = yield* Effect.result(links.resolve(environmentId));
      if (Result.isFailure(reached))
        return waiting(reached.failure.reason === "unreachable" ? "connection" : "link");
      const sent = yield* Effect.result(
        peers.call({
          environmentId,
          tool: DELIVER_TOOL,
          arguments: audio,
          limits: { runtimeMode: access.value, interactionMode: "default" },
          sender: { environmentId: localId, threadId, title: recording.device ?? "" },
          success: AudioDelivered,
        }),
      );
      if (Result.isFailure(sent))
        // A machine without this tool, or a link it does not take, never got the text.
        return sent.failure.code === "capability_denied" || sent.failure.code === "invalid_request"
          ? waiting("link")
          : waiting("connection", true);
      const { status, messageId } = sent.success;
      if (status === "above-link") return waiting("access");
      if (status === "busy") return waiting("agent");
      if (status !== "sent") return { status };
      return { status, messageId: messageId ?? jobId };
    }, Effect.mapError(stepError)),
  };

  /** The chats of this machine take their audios with them when they are deleted. */
  const cancelFor = Effect.fn("JocaAudio.cancelFor")(
    function* (isGone: (threadId: ThreadId) => Effect.Effect<boolean>) {
      for (const { status } of yield* store.pending) {
        const { target, jobId } = status;
        if (target.kind !== "thread" || target.environmentId !== localId) continue;
        if (!(yield* isGone(target.threadId))) continue;
        const cancelled = yield* store.update(jobId, (job) => ({
          ...job,
          status: { ...job.status, state: "cancelled" },
        }));
        if (!cancelled) continue;
        yield* worker.interrupt(jobId);
        contexts.delete(jobId);
      }
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Joca audio could not follow a deleted chat", { cause }),
    ),
  );

  const worker = yield* makeWorker(store, steps, yield* Effect.scope);
  yield* forkParked(
    store.prune.pipe(
      Effect.catchCause((cause) => Effect.logWarning("Joca audio could not tidy up", { cause })),
      Effect.andThen(cancelFor((threadId) => isChatDeleted(threads, threadId))),
      Effect.andThen(worker.run),
    ),
  );
  yield* forkParked(
    Stream.runForEach(threads.streamDomainEvents, (event) =>
      event.type === "thread.deleted"
        ? cancelFor((threadId) => Effect.succeed(threadId === event.threadId))
        : Effect.void,
    ),
  );

  const settled = (status: JocaAudioChanged) =>
    Effect.sync(() => {
      if (status.state === "delivered" || status.state === "cancelled")
        contexts.delete(status.jobId);
    });

  return JocaAudio.of({
    enqueue: Effect.fn("JocaAudio.enqueue")(function* (input) {
      const { target, intent, context, jobId } = input;
      if (
        (intent === "send" && target.kind !== "thread") ||
        (intent === "paste" && target.kind !== "external")
      )
        return yield* new JocaAudioError({ reason: "invalid" });
      if (context) contexts.set(jobId, context);
      const status = yield* store.enqueue(input);
      if (status.state === "received") yield* worker.wake;
      yield* settled(status);
      return status;
    }, reported),
    action: Effect.fn("JocaAudio.action")(function* (input) {
      const status = yield* store.action(input);
      if (status.state === "cancelled") yield* worker.interrupt(status.jobId);
      yield* settled(status);
      yield* worker.wake;
      return status;
    }, reported),
    get: Effect.fn("JocaAudio.get")(function* (jobId) {
      const job = yield* store.get(jobId);
      if (!job) return null;
      const { modelSelection, steer, runtimeMode, interactionMode, saidAt, device, written } =
        job.recording ?? {};
      return {
        ...job.status,
        ...job.transcript,
        ...(job.prepared === null
          ? {}
          : {
              cleaned:
                job.status.intent === "draft" ? jocaRequestWords(job.prepared) : job.prepared,
            }),
        ...(modelSelection ? { modelSelection } : {}),
        ...(steer === undefined ? {} : { steer }),
        ...(runtimeMode ? { runtimeMode } : {}),
        ...(interactionMode ? { interactionMode } : {}),
        ...(saidAt === undefined ? {} : { saidAt }),
        ...(device ? { device } : {}),
        ...(written ? { written } : {}),
      };
    }, reported),
    read: Effect.fn("JocaAudio.read")(function* ({ jobId, offset }) {
      return yield* store.read(jobId, offset);
    }, reported),
    post: Effect.fn("JocaAudio.post")(function* (input) {
      return yield* post(input);
    }, reported),
    updates: store.updates.pipe(
      Stream.catch((error) =>
        Stream.fromEffect(
          Effect.logError("Joca audio updates failed", { error }).pipe(
            Effect.andThen(Effect.fail(new JocaAudioError({ reason: "storage" }))),
          ),
        ),
      ),
    ),
  });
});

export const layer = Layer.effect(JocaAudio, make).pipe(
  Layer.provide(Layer.mergeAll(Translator.layer, JocaArquivoDoBot.layer)),
);
