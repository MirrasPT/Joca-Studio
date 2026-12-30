import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AssistantId,
  AuthSessionId,
  AuthStandardClientScopes,
  CommandId,
  EnvironmentId,
  type JocaUsageRecordInput,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  TextGenerationError,
  ThreadId,
} from "@t3tools/contracts";
import { jocaRequestText, readJocaRequest } from "@t3tools/shared/jocaTradutor";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as RpcTest from "effect/rpc/RpcTest";
import * as TestClock from "effect/testing/TestClock";
import { layerTestAnalytics } from "../../../testkit/AnalyticsFixtures.ts";
import { layerLedger } from "../../../testkit/JocaGastoLedger.ts";
import type * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderInstanceRegistry from "../../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as RpcInstrumentation from "../../observability/RpcInstrumentation.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ServerRuntimeStartup from "../../serverRuntimeStartup.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as TextGenerators from "../../textGeneration/TextGenerators.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as Ws from "../../ws.ts";
import { bancada } from "../assistentes/bancada.testkit.ts";
import * as Gestao from "../assistentes/gestao.ts";
import { TetoAtingido } from "../gasto/conta.ts";
import { TarefaDeTexto } from "../gasto/tarefa.ts";
import * as Gate from "./gate.ts";
import * as Translator from "./JocaTranslator.ts";
import { interpret, protect, termsIn, translationPrompt } from "./translation.ts";

it("keeps literal content intact or rejects the whole rewrite", () => {
  const original =
    "Olha, quando corro `npm run build` em C:\\Users\\dev\\app fica «erro» e depois não sai daí.";
  const { input, restore } = protect(original);
  assert.equal(restore(input), original);
  const parse = (technical: string) =>
    interpret({
      original,
      cleanup: null,
      known: new Set(),
      explanations: "all",
      raw: `não sai daí | ${technical} | bloqueio | Deixa de responder.`,
    });
  assert.equal(
    parse("Investigar o bloqueio de ⟦1⟧ em ⟦2⟧ com ⟦3⟧.").prepared?.technical,
    "Investigar o bloqueio de `npm run build` em C:\\Users\\dev\\app com «erro».",
  );
  assert.equal(parse("Trocar ⟦1⟧ por ⟦3⟧.").reason, "literals");
  assert.equal(parse("Trocar ⟦2⟧ por ⟦1⟧ e ⟦3⟧.").reason, "literals");
});

it("keeps a clean dictation whatever happens to its points", () => {
  const original = "Abre o main.ts, corrijo, abre o index.ts porque aquilo está estranho.";
  const parse = (raw: string) =>
    interpret({
      original,
      raw,
      cleanup: (text) => text,
      known: new Set(),
      explanations: "all",
    });
  const cleaned = "Abre o index.ts, porque aquilo está estranho.";
  const tagged = "<cleaned>Abre o ⟦2⟧, porque aquilo está estranho.</cleaned>\n";
  const both = parse(tagged + "aquilo está estranho | Rever o comportamento de ⟦2⟧. | revisão");
  assert.equal(both.prepared?.cleaned, cleaned);
  assert.equal(both.prepared?.technical, "Rever o comportamento de index.ts.");
  for (const points of ["", "sem linhas certas", "aquilo está estranho | Rever ⟦1⟧. | revisão"]) {
    const { prepared, reason } = parse(tagged + points);
    assert.equal(prepared?.cleaned, cleaned);
    assert.isUndefined(prepared?.points);
    assert.isDefined(reason);
  }
  const swapped = "<cleaned>Abre o ⟦2⟧ e o ⟦1⟧.</cleaned>";
  const invented = "<cleaned>Abre o ⟦3⟧.</cleaned>";
  for (const raw of [swapped, invented]) assert.isNull(parse(raw).prepared);
});

it("follows the person's own terms, instructions and length of explanations", () => {
  const terms = [
    { said: "o chumbinho", term: "badge", meaning: "A bolinha com o número." },
    { said: "a gaveta", term: "drawer" },
  ];
  const original = "Quero que o Chumbinho, ali em cima, fique laranja.";
  const own = termsIn(original, terms);
  assert.deepEqual(own, [terms[0]]);
  assert.lengthOf(termsIn("O chumbo e a gavetinha.", terms), 0);
  assert.lengthOf(termsIn("As cenas da gaveta.", [{ said: "…", term: "x" }]), 0);
  const ask = (detail: "short" | "long", instructions: string) =>
    translationPrompt({
      text: original,
      locale: "pt-PT",
      cleanup: false,
      context: {},
      corrections: [],
      terms: own,
      instructions,
      detail,
      button: false,
      literals: [],
    });
  assert.include(ask("short", ""), "at most 12");
  assert.notInclude(ask("short", ""), "preferences");
  const long = ask("long", "Trata-me por tu.");
  assert.include(long, "at most 40 words");
  assert.include(long, '"preferences":"Trata-me por tu."');
  assert.include(long, '"said":"o chumbinho","term":"badge"');
  const read = (explanations: "all" | "none") =>
    interpret({
      original,
      cleanup: null,
      known: new Set(),
      explanations,
      terms: own,
      raw: "o Chumbinho | Pintar o badge de laranja. | Badge | Um indicador.",
    }).prepared?.points?.[0];
  assert.equal(read("all")?.meaning, "A bolinha com o número.");
  assert.isUndefined(read("none")?.meaning);
});

it("hides every literal from the model, and only literals", () => {
  const text =
    "don't touch it's label, vê código/ação.ts, disco\\pasta\\x, config.yml, a@exemplo.pt e [foto](t3-context://v1/image/a1) com --no-verify\n> citação solta";
  const { input, values, restore } = protect(text);
  assert.equal(restore(input), text);
  assert.include(input, "don't touch it's label");
  assert.deepEqual(values, [
    "código/ação.ts",
    "disco\\pasta\\x",
    "config.yml",
    "a@exemplo.pt",
    "[foto](t3-context://v1/image/a1)",
    "--no-verify",
    "> citação solta",
  ]);
});

it("reads back the person's words with whatever the composer adds around them", () => {
  const points = [{ said: "aquilo", technical: "O botão de guardar.", term: "botão" }];
  const text = jocaRequestText({ cleaned: "Muda aquilo.", points }, "Muda o botão azul.");
  const read = readJocaRequest("[reply] " + text + " [note]");
  assert.equal(read?.original, "[reply] Muda aquilo. [note]");
  assert.equal(read?.technical, "Muda o botão azul.");
  const oversized = [{ ...points[0]!, technical: "x".repeat(1001) }];
  assert.equal(jocaRequestText({ cleaned: "Muda aquilo.", points: oversized }), "Muda aquilo.");
});

it.effect(
  "prepares once, honours overrides, steers once and sends the original when generation fails",
  () => {
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const prompts: string[] = [];
    const usages: string[] = [];
    let down = false;
    let capped = false;
    let hangs: Deferred.Deferred<void> | null = null;
    let dictated: string | null = null;
    let providers: ReadonlyArray<ServerProvider> = [];
    const original = "Quando carrego em guardar não acontece nada e fico à espera.";
    const technical = "Mostrar o estado da gravação.";
    const generator = Layer.effect(
      TextGeneration.TextGeneration,
      Effect.gen(function* () {
        const real = yield* TextGeneration.TextGeneration;
        return TextGeneration.TextGeneration.of({
          ...real,
          generateTranscriptionPostProcessing: ({ prompt }) =>
            Effect.gen(function* () {
              prompts.push(prompt);
              // The real service books the spend under this task name.
              usages.push((yield* TarefaDeTexto).feature);
              if (hangs) {
                yield* Deferred.succeed(hangs, undefined);
                return yield* Effect.never;
              }
              if (capped) {
                return yield* new TextGenerationError({
                  operation: "generateTranscriptionPostProcessing",
                  detail: "Over the cap",
                  cause: new TetoAtingido({ fallbackToFree: false }),
                });
              }
              if (down) {
                return yield* new TextGenerationError({
                  operation: "generateTranscriptionPostProcessing",
                  detail: "Offline",
                });
              }
              return {
                transcription: `${dictated === null ? "" : `<cleaned>${dictated}</cleaned>\n`}não acontece nada | ${technical} | estado | Mostra se está a guardar.\nsuggestion: Mudar a cor.`,
              };
            }),
        });
      }),
    );
    return Effect.gen(function* () {
      const service = yield* Translator.JocaTranslator;
      const management = yield* Gestao.JocaAssistentesGestao;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
      const assistant = yield* management.criar({
        requestId: AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c11"),
        name: "Bia",
        instructions: "Revê a loja.",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      });
      const threadId = assistant.mainThreadId!;
      const request = {
        target: { environmentId, threadId, kind: "thread" as const },
        original,
        locale: "pt-PT",
        jobId: "audio",
        frameRefs: [],
        alreadyTranslated: false,
        mode: "auto" as const,
        cleanup: null,
        limitMs: 8_000,
      };
      yield* service.set({ threadId, scope: "assistant", mode: "off" });
      assert.equal(
        (yield* service.prepareJocaRequest({ ...request, mode: "manual" })).cleaned,
        original,
      );
      yield* service.set({ threadId, scope: "chat", mode: "button" });
      yield* service.prepareJocaRequest(request);
      assert.lengthOf(prompts, 0);
      const preview = yield* service.prepareJocaRequest({ ...request, mode: "manual" });
      assert.equal(preview.technical, technical);
      assert.ok(preview.points?.[0]?.meaning);
      yield* service.prepareJocaRequest({ ...request, alreadyTranslated: true });
      assert.lengthOf(prompts, 1);
      yield* service.set({ threadId, scope: "chat", mode: "auto" });
      yield* service.prepareJocaRequest({ ...request, original: "Sim, avança." });
      dictated = original.replace("guardar", "Guardar");
      const audio = yield* service.prepareJocaRequest({
        ...request,
        cleanup: {
          speechCustomWords: [],
          speechPostProcessingPrompt: { mode: "default", customInstructions: "" },
        },
      });
      assert.lengthOf(prompts, 2);
      assert.deepEqual(usages, ["translator", "translator"]);
      assert.equal(audio.cleaned, dictated);
      assert.ok(audio.points?.[0]?.meaning);
      yield* service.seen(["Estado"]);
      const again = yield* service.prepareJocaRequest(request);
      assert.isUndefined(again.points?.[0]?.meaning);
      const text = jocaRequestText(audio);
      assert.equal(readJocaRequest(text)?.original, dictated);
      dictated = null;
      const send = (id: string, body: string) =>
        threads.sendToThread({
          commandId: CommandId.make(id),
          threadId,
          messageId: MessageId.make(id),
          projectId: assistant.projectId!,
          text: body,
          attachments: [],
          mode: "auto",
          createdBy: "user",
          creationSource: "web",
        });
      const sent = yield* send("first", text);
      yield* worker.drain();
      assert.lengthOf(turns, 1);
      assert.include(turns[0]!.turn.message.text, audio.cleaned);
      assert.include(turns[0]!.turn.message.text, technical);
      const correction = {
        threadId,
        messageId: sent.message.id,
        index: 0,
        correction: "O botão não executa a ação.",
      };
      // What an assistant wrote is never quoted as the person's, whatever points it carries.
      const alheia = yield* threads.sendToThread({
        commandId: CommandId.make("alheia"),
        threadId,
        messageId: MessageId.make("alheia"),
        projectId: assistant.projectId!,
        text,
        attachments: [],
        mode: "queue",
        createdBy: "agent",
        creationSource: "mcp",
      });
      const recusada = yield* service
        .correct({ ...correction, messageId: alheia.message.id })
        .pipe(Effect.flip);
      assert.equal(recusada.reason, "missing");
      // Through another of the person's machines: only what they dictated there is theirs.
      const deLa = (id: string, dictated: boolean) =>
        threads.sendToThread({
          commandId: CommandId.make(id),
          threadId,
          messageId: MessageId.make(id),
          projectId: assistant.projectId!,
          text,
          attachments: [],
          mode: "queue",
          createdBy: "agent",
          creationSource: "mcp",
          linkedSender: {
            environmentId: EnvironmentId.make("outra"),
            threadId: ThreadId.make("thread:la"),
            title: "Telemóvel",
            ...(dictated ? { dictated } : {}),
          },
        });
      const deAssistente = yield* deLa("message:mcp:la", false);
      const ditada = yield* deLa("joca-audio:la", true);
      const tambemRecusada = yield* service
        .correct({ ...correction, messageId: deAssistente.message.id })
        .pipe(Effect.flip);
      assert.equal(tambemRecusada.reason, "missing");
      yield* service.correct(correction);
      yield* service.correct(correction);
      const messages = (yield* threads.getThreadRecords(threadId, ["messages"])).messages;
      assert.lengthOf(
        messages.filter((m) => m.text.includes(correction.correction)),
        1,
      );
      // A hint for the model in the same project, never an answer of its own.
      assert.equal((yield* service.prepareJocaRequest(request)).technical, technical);
      assert.include(prompts.at(-1), correction.correction);
      yield* service.prepareJocaRequest({
        ...request,
        target: { ...request.target, threadId: ThreadId.make("not-created-yet") },
      });
      assert.notInclude(prompts.at(-1), correction.correction);
      const [learnt] = yield* service.corrections;
      assert.include(learnt, { said: "não acontece nada", correction: correction.correction });
      yield* service.forget(learnt!);
      assert.lengthOf(yield* service.corrections, 0);
      yield* service.correct({ ...correction, messageId: ditada.message.id });
      assert.lengthOf(yield* service.corrections, 1);
      hangs = yield* Deferred.make<void>();
      const slow = yield* Effect.forkChild(service.prepareJocaRequest(request));
      yield* Deferred.await(hangs);
      yield* TestClock.adjust("8 seconds");
      assert.deepEqual(yield* Fiber.join(slow), {
        original,
        cleaned: original,
        problem: "unavailable",
      });
      hangs = null;
      capped = true;
      assert.deepEqual(yield* service.prepareJocaRequest(request), { original, cleaned: original });
      capped = false;
      // A chosen model stays the only one to read the chat, so its missing sign-in is said.
      const chosen = { instanceId: ProviderInstanceId.make("codex"), model: "test" };
      providers = [
        { instanceId: chosen.instanceId, enabled: true, auth: { status: "unauthenticated" } },
      ] as unknown as ReadonlyArray<ServerProvider>;
      const preferences = yield* ServerSettings.ServerSettingsService;
      const choose = (model: unknown, revision: number) =>
        preferences.updatePersonEntries((person) => ({
          ...person,
          jocaTranslatorModel: {
            value: JSON.stringify(model),
            revision,
            updatedAt: "2026-12-20T10:00:00.000Z",
          },
        }));
      yield* choose(chosen, 1);
      assert.equal((yield* service.prepareJocaRequest(request)).problem, "model");
      yield* choose("fast", 2);
      down = true;
      const fallback = yield* service.prepareJocaRequest(request);
      assert.equal(fallback.problem, "unavailable");
      assert.equal(jocaRequestText(fallback), original);
      yield* send("offline", jocaRequestText(fallback));
      yield* send("offline", jocaRequestText(fallback));
      const delivered = (yield* threads.getThreadRecords(threadId, ["messages"])).messages;
      assert.lengthOf(
        delivered.filter((m) => m.text === original),
        1,
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(Translator.layer, Gestao.layer).pipe(
          Layer.provide(
            Layer.merge(
              generator,
              Layer.effect(
                ProviderRegistry.ProviderRegistry,
                Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
                  ...registry,
                  getProviders: Effect.sync(() => providers),
                })),
              ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
            ),
          ),
          Layer.provideMerge(bancada({ turns })),
        ),
      ),
    );
  },
);

/** The translator and the chats behind the connection every client uses, with a scripted model. */
const connection = (databasePath?: string) => {
  const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
  const asked: string[] = [];
  const answers = new Map<string, Deferred.Deferred<string>>();
  const waits = new Map<string, Deferred.Deferred<void>>();
  const entry = <A>(map: Map<string, Deferred.Deferred<A>>, words: string) => {
    const known = map.get(words) ?? Deferred.makeUnsafe<A>();
    map.set(words, known);
    return known;
  };
  const uses: JocaUsageRecordInput[] = [];
  const instance = {
    textGeneration: {
      generateTranscriptionPostProcessing: Effect.fn("test.translate")(function* ({ prompt }) {
        const [words, answer] = [...answers].findLast(([text]) => prompt.includes(text))!;
        asked.push(words);
        yield* Deferred.succeed(entry(waits, words), undefined);
        return { transcription: yield* Deferred.await(answer) };
      }),
    } as Partial<ProviderInstance["textGeneration"]>,
  } as ProviderInstance;
  // The server's own text generation over a scripted model, so `uses` is what the ledger is told.
  const generator = Layer.effect(TextGeneration.TextGeneration, TextGeneration.make).pipe(
    Layer.provide(TextGenerators.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("unexpected http request")),
        ),
        layerLedger(uses),
        Layer.effect(
          ProviderInstanceRegistry.ProviderInstanceRegistry,
          Effect.map(ProviderInstanceRegistry.ProviderInstanceRegistry, (empty) =>
            ProviderInstanceRegistry.ProviderInstanceRegistry.of({
              ...empty,
              getInstance: () => Effect.succeed(instance),
            }),
          ),
        ),
      ),
    ),
  );
  const services = Layer.mergeAll(
    Layer.succeed(
      ServerRuntimeStartup.ServerRuntimeStartup,
      ServerRuntimeStartup.ServerRuntimeStartup.of({
        awaitCommandReady: Effect.void,
        markHttpListening: Effect.void,
        enqueueCommand: (command) => command,
      }),
    ),
    layerTestAnalytics,
    DocumentText.layer,
  );
  const layer = Layer.mergeAll(
    Translator.layer.pipe(Layer.provide(generator)),
    Gestao.layer,
    RpcAuthorization.layer(AuthStandardClientScopes),
    RpcInstrumentation.makeRpcInstrumentationLayer({ userAgent: undefined, surface: undefined }),
    Ws.layerOrchestrationDispatchWsRpc({
      currentSession: {
        sessionId: AuthSessionId.make("owner"),
        subject: "owner",
        method: "browser-session-cookie",
        scopes: [...AuthStandardClientScopes],
      },
      clientAnalyticsProps: {},
    }).pipe(Layer.provide(services)),
  ).pipe(
    Layer.provideMerge(bancada({ turns, ...(databasePath === undefined ? {} : { databasePath }) })),
  );
  const jocaRequest = { state: "preparing", locale: "pt-PT" } as const;
  const context = { version: 1 as const, records: [], jocaRequest };
  const open = Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(Ws.OrchestrationDispatchWsRpcGroup);
    const threads = yield* ThreadManagement.ThreadManagementService;
    const management = yield* Gestao.JocaAssistentesGestao;
    const dispatch = client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand];
    const read = (threadId: ThreadId, id: string) =>
      Effect.map(threads.getMessagesById(threadId, [MessageId.make(id)]), (messages) =>
        messages.get(MessageId.make(id))!,
      );
    return {
      client,
      dispatch,
      threads,
      gate: yield* Gate.JocaRequestGate,
      worker: yield* EffectWorker.OrchestrationEffectWorkerV2,
      read,
      assistant: (requestId: string) =>
        management.criar({
          requestId: AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c" + requestId),
          name: "Bia " + requestId,
          instructions: "Revê a loja.",
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
        }),
      send: (threadId: ThreadId, id: string, text: string, queue = false) =>
        dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(id),
          threadId,
          messageId: MessageId.make(id),
          text,
          attachments: [],
          context,
          dispatchMode: { type: queue ? "queue_after_active" : "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        }),
      edit: Effect.fnUntraced(function* (threadId: ThreadId, id: string, text: string) {
        const { runId } = yield* read(threadId, id);
        yield* dispatch({
          type: "queued-run.edit",
          commandId: CommandId.make(`${id}:${text}`),
          threadId,
          runId: runId!,
          text,
          context,
        });
      }),
      runReaches: Effect.fnUntraced(function* (threadId: ThreadId, id: string, status: string) {
        const { runId } = yield* read(threadId, id);
        const { runs } = yield* threads.getThreadRecords(threadId, ["runs"], { runIds: [runId!] });
        if (runs[0]?.status === status) return;
        yield* threads.streamStoredEventsFrom({ threadId }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "run.updated" &&
              event.payload.id === runId &&
              event.payload.status === status,
          ),
          Stream.take(1),
          Stream.runDrain,
        );
      }),
      /** Waits for the app to end the mark; nothing here asks it to. */
      settled: Effect.fnUntraced(function* (threadId: ThreadId, id: string) {
        const now = yield* read(threadId, id);
        if (now.context?.jocaRequest?.state !== "preparing") return now;
        yield* threads.streamStoredEventsFrom({ threadId }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "message.updated" &&
              event.payload.id === id &&
              event.payload.context?.jocaRequest?.state !== "preparing",
          ),
          Stream.take(1),
          Stream.runDrain,
        );
        return yield* read(threadId, id);
      }),
    };
  });
  return {
    turns,
    asked,
    /** One line per translation the ledger was told of, with the assistant it was for. */
    booked: () => uses.map(({ feature, assistantName }) => `${feature}: ${assistantName}`),
    context,
    layer,
    open,
    /** Waits until the model has these words. */
    modelHas: (words: string) => {
      entry(answers, words);
      return Deferred.await(entry(waits, words));
    },
    expect: (words: string) => void entry(answers, words),
    answer: (words: string, points: string) => Deferred.succeed(entry(answers, words), points),
  };
};
const failedMark = { state: "failed", locale: "pt-PT", problem: "unavailable" } as const;

it.effect("answers the chat at once and starts the agent only when the request is ready", () => {
  const bench = connection();
  const { turns } = bench;
  return Effect.gen(function* () {
    const { assistant, send, read, settled, worker, gate } = yield* bench.open;
    const one = (yield* assistant("12")).mainThreadId!;
    const words = "Quando carrego em guardar aquilo não acontece nada.";
    bench.expect(words);
    yield* send(one, "one", words);
    // In the chat already, in the person's words.
    assert.equal((yield* read(one, "one")).text, words);
    // Ready before the first one, yet it keeps its place.
    const behind = "Quando acabares isso vê se aquilo do menu também fica bem.";
    yield* bench.answer(behind, "aquilo do menu | Rever o menu. | menu");
    yield* send(one, "next", behind, true);
    assert.equal(readJocaRequest((yield* settled(one, "next")).text)?.original, behind);
    const first = yield* Effect.forkChild(worker.drain());
    yield* bench.modelHas(words);
    assert.lengthOf(turns, 0);
    yield* bench.answer(words, "não acontece nada | Corrigir o guardar. | evento");
    yield* Fiber.join(first);
    assert.lengthOf(turns, 1);
    assert.include(turns[0]!.turn.message.text, "Corrigir o guardar.");
    const done = yield* read(one, "one");
    assert.equal(readJocaRequest(done.text)?.original, words);
    assert.isUndefined(done.context?.jocaRequest);

    const received = (said: string) =>
      turns.map(({ turn }) => turn.message.text).filter((text) => text.endsWith(said));
    const two = (yield* assistant("13")).mainThreadId!;
    const late = "Quando abro a loja aquilo fica estranho e depois não volta.";
    bench.expect(late);
    yield* send(two, "two", late);
    const second = yield* Effect.forkChild(worker.drain());
    yield* bench.modelHas(late);
    yield* TestClock.adjust("21 seconds");
    yield* Fiber.join(second);
    assert.lengthOf(received(late), 1);
    assert.deepEqual((yield* read(two, "two")).context?.jocaRequest, failedMark);

    const three = (yield* assistant("14")).mainThreadId!;
    const now = "Quando fecho a loja aquilo fica aberto e depois não fecha.";
    bench.expect(now);
    yield* send(three, "three", now);
    const third = yield* Effect.forkChild(worker.drain());
    yield* bench.modelHas(now);
    yield* gate.sendAsIs(three, MessageId.make("three"));
    yield* Fiber.join(third);
    assert.lengthOf(received(now), 1);
    assert.isUndefined((yield* read(three, "three")).context?.jocaRequest);
  }).pipe(Effect.provide(bench.layer));
});

const earlier = "Vê aquilo do menu, fica estranho e não sei porquê.";
const edited = "Afinal é aquilo do rodapé, fica estranho e não sei porquê.";

it.effect("translates the new words of a queued message edited while it was translated", () => {
  const bench = connection();
  return Effect.gen(function* () {
    const { assistant, send, edit, settled, runReaches, worker, threads } = yield* bench.open;
    const chat = (yield* assistant("21")).mainThreadId!;
    const first = "Quando carrego em guardar aquilo não acontece nada.";
    yield* bench.answer(first, "não acontece nada | Corrigir o guardar. | evento");
    yield* send(chat, "first", first);
    yield* worker.drain();
    bench.expect(earlier);
    yield* send(chat, "queued", earlier, true);
    yield* bench.modelHas(earlier);
    bench.expect(edited);
    yield* edit(chat, "queued", edited);
    // The old words never get their answer: nobody waits for it.
    yield* bench.modelHas(edited);

    // Its turn comes before the translation does, and waits for the new words.
    const { turn, events } = bench.turns[0]!;
    const { providerTurns } = yield* threads.getThreadRecords(chat, ["providerTurns"]);
    const providerTurn = providerTurns.find(({ runAttemptId }) => runAttemptId === turn.attemptId)!;
    const completedAt = yield* DateTime.now;
    const driver = ProviderDriverKind.make("codex");
    yield* Queue.offerAll(events, [
      {
        type: "provider_turn.updated",
        driver,
        providerTurn: { ...providerTurn, status: "completed", completedAt },
      },
      {
        type: "turn.terminal",
        driver,
        providerThreadId: providerTurn.providerThreadId,
        providerTurnId: providerTurn.id,
        runOrdinal: turn.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      },
    ]);
    yield* runReaches(chat, "first", "completed");
    const ending = yield* Effect.forkChild(worker.drain());
    yield* runReaches(chat, "queued", "starting");
    const next = yield* Fiber.join(ending).pipe(Effect.andThen(worker.drain()), Effect.forkChild);
    assert.lengthOf(bench.turns, 1);
    yield* bench.answer(edited, "aquilo do rodapé | Rever o rodapé. | rodapé");
    const message = yield* settled(chat, "queued");
    assert.equal(readJocaRequest(message.text)?.original, edited);
    assert.isUndefined(message.context?.jocaRequest);
    yield* Fiber.join(next);
    assert.include(bench.turns[1]!.turn.message.text, "Rever o rodapé.");
    // The dropped translation was asked of the model too, so it counts.
    assert.deepEqual(bench.asked, [first, earlier, edited]);
    assert.deepEqual(bench.booked(), Array(3).fill("translator: Bia 21"));
  }).pipe(Effect.provide(bench.layer));
});

it.effect("lets the original go when an edited message runs out of time", () => {
  const bench = connection();
  return Effect.gen(function* () {
    const { assistant, send, edit, settled, worker } = yield* bench.open;
    const chat = (yield* assistant("22")).mainThreadId!;
    const first = "Quando carrego em guardar aquilo não acontece nada.";
    yield* bench.answer(first, "não acontece nada | Corrigir o guardar. | evento");
    yield* send(chat, "first", first);
    yield* worker.drain();
    bench.expect(earlier);
    yield* send(chat, "queued", earlier, true);
    yield* bench.modelHas(earlier);
    bench.expect(edited);
    yield* edit(chat, "queued", edited);
    yield* bench.modelHas(edited);
    yield* TestClock.adjust("21 seconds");
    const message = yield* settled(chat, "queued");
    assert.equal(message.text, edited);
    assert.deepEqual(message.context?.jocaRequest, failedMark);
  }).pipe(Effect.provide(bench.layer));
});

it.live("ends the wait of a new chat whose folder fails, and of one archived meanwhile", () => {
  const bench = connection();
  return Effect.gen(function* () {
    const { client, assistant, send, settled, runReaches, dispatch } = yield* bench.open;
    const { projectId, mainThreadId } = yield* assistant("23");
    yield* bench.answer(earlier, "aquilo do menu | Rever o menu. | menu");
    // A repository without a commit has nothing to copy the new chat's folder from.
    const project = yield* (yield* ProjectService.ProjectService).getById(projectId!);
    yield* (yield* GitVcsDriver.GitVcsDriver).initRepo({
      cwd: Option.getOrThrow(project).workspaceRoot,
    });
    const threadId = ThreadId.make("new-chat");
    yield* client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
      commandId: CommandId.make("launch"),
      threadId,
      projectId: projectId!,
      title: "Novo chat",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "worktree", baseRef: "main" },
      initialMessage: {
        messageId: MessageId.make("launched"),
        text: earlier,
        context: bench.context,
        attachments: [],
      },
    });
    const launched = yield* settled(threadId, "launched");
    assert.equal(readJocaRequest(launched.text)?.original, earlier);
    yield* runReaches(threadId, "launched", "failed");
    assert.lengthOf(bench.turns, 0);

    bench.expect(edited);
    yield* send(mainThreadId!, "archived", edited);
    yield* bench.modelHas(edited);
    yield* dispatch({
      type: "thread.archive",
      commandId: CommandId.make("archive"),
      threadId: mainThreadId!,
    });
    yield* bench.answer(edited, "aquilo do rodapé | Rever o rodapé. | rodapé");
    const archived = yield* settled(mainThreadId!, "archived");
    assert.equal(readJocaRequest(archived.text)?.original, edited);
  }).pipe(Effect.provide(bench.layer));
});

it.effect("takes up after a restart what was waiting, and closes a mark left alone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "joca-restart-" });
    const database = path.join(folder, "state.sqlite");
    const before = connection(database);
    const chat = yield* Effect.gen(function* () {
      const { assistant, send } = yield* before.open;
      const threadId = (yield* assistant("24")).mainThreadId!;
      before.expect(earlier);
      yield* send(threadId, "waiting", earlier);
      yield* before.modelHas(earlier);
      return threadId;
    }).pipe(Effect.scoped, Effect.provide(before.layer));

    const after = connection(database);
    yield* Effect.gen(function* () {
      const { gate, read, settled, threads } = yield* after.open;
      assert.equal((yield* read(chat, "waiting")).context?.jocaRequest?.state, "preparing");
      yield* after.answer(earlier, "aquilo do menu | Rever o menu. | menu");
      yield* gate.watch;
      const waiting = yield* settled(chat, "waiting");
      assert.equal(readJocaRequest(waiting.text)?.original, earlier);
      assert.isUndefined(waiting.context?.jocaRequest);

      // Accepted, and the process that should have begun its translation is not there.
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("alone"),
        threadId: chat,
        messageId: MessageId.make("alone"),
        text: edited,
        attachments: [],
        context: after.context,
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* TestClock.adjust("2 minutes");
      const alone = yield* settled(chat, "alone");
      assert.equal(alone.text, edited);
      assert.deepEqual(alone.context?.jocaRequest, failedMark);
      assert.deepEqual(after.asked, [earlier]);
      // Taken up once and booked once; the mark closed with the original cost nothing.
      assert.deepEqual(after.booked(), ["translator: Bia 24"]);
    }).pipe(Effect.scoped, Effect.provide(after.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
