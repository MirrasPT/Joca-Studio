import type { AssistantId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import type { AutoridadeDoFio } from "./autoridade.ts";
import type { JocaAssistentes } from "./JocaAssistentes.ts";
import type { QuemAbre } from "./quemAbre.ts";

/** Who owns the chats and folders here; `/mcp` sets it for each request. */
export const Donos = Context.Reference<
  Pick<JocaAssistentes["Service"], "donoDoFio" | "donoDaPasta" | "obter"> | undefined
>("t3/joca/assistentes/guarda/Donos", { defaultValue: () => undefined });

type Quem = Pick<
  McpInvocationContext.McpInvocationScope,
  "thread" | "client" | "assistant" | "environmentId"
>;

/** The assistant a call acts for, here or on a linked machine; undefined: none. */
export const quemChama = (scope: Quem): QuemAbre | undefined => {
  const { assistant, thread, client } = scope;
  if (thread !== undefined) {
    return assistant === undefined
      ? undefined
      : {
          launcher: { environmentId: null, threadId: thread.threadId },
          assistantId: assistant.id,
          assistantEnvironmentId: assistant.environmentId,
        };
  }
  const remoto = client?.senderAssistant;
  const sender = client?.senderThread;
  return remoto === undefined || sender === undefined
    ? undefined
    : {
        launcher: { environmentId: sender.environmentId, threadId: sender.threadId },
        assistantId: remoto.id,
        assistantEnvironmentId:
          remoto.environmentId === scope.environmentId ? null : remoto.environmentId,
      };
};

const SO_LEEM =
  /^(?:list|read|get)_|_(?:read|list|status|search|overview|links|capabilities|logs|in_use|wait|peer|snapshot|observe|screenshot)$/;
const ACOES_QUE_LEEM = new Set(["list", "read", "status"]);
/** They put words in the mouth of whoever uses the chat, with no sender for its limits to follow. */
const FALAM_PELA_PESSOA = new Set(["t3_queue", "t3_pending_request", "t3_thread_transfer"]);

/** Its steps run later as the server's own work, where no assistant's limits follow. */
const doFluxo =
  "An assistant does not start or change workflow runs: their steps run without its limits. Nothing was changed. Do the work here or in a bot of your own, or ask the user to start the run.";
const FLUXO_QUE_LE = new Set(["list", "read", "questions", "store"]);

const texto = (valor: unknown) => (typeof valor === "string" && valor !== "" ? [valor] : []);
const textos = (valor: unknown) => (Array.isArray(valor) ? valor.flatMap(texto) : texto(valor));

/** Every chat, project and folder a call names, whichever tool it is. */
const alvosDe = (payload: Readonly<Record<string, unknown>>) => {
  const plano = Predicate.isReadonlyObject(payload.workspaceStrategy)
    ? (payload.workspaceStrategy as Record<string, unknown>)
    : {};
  const pastasSeguidas = Array.isArray(payload.trackedFolders)
    ? payload.trackedFolders.map((pasta: unknown) =>
        Predicate.isReadonlyObject(pasta) ? (pasta as Record<string, unknown>).path : undefined,
      )
    : [];
  return {
    fios: ["threadId", "threadIds", "sourceThreadId", "targetThreadId", "parentThreadId"].flatMap(
      (campo) => textos(payload[campo]).map((id) => ({ campo, id: id as ThreadId })),
    ),
    projetos: textos(payload.projectId).map((id) => id as ProjectId),
    caminhos: [
      payload.workspaceRoot,
      payload.worktreePath,
      payload.destinationPath,
      ...pastasSeguidas,
      plano.worktreePath,
    ].flatMap(texto),
  };
};

const mesmo = (dono: AutoridadeDoFio, quem: QuemAbre) =>
  dono.tipo === "assistente" &&
  dono.assistantId !== null &&
  dono.assistantId === quem.assistantId &&
  dono.environmentId === quem.assistantEnvironmentId;

const semLeitura =
  "Could not read which assistant this belongs to, so nothing was changed. Retry in a moment, and tell the user if it goes on.";
const deOutro = (o: "chat" | "folder", nome: string | null) =>
  `This ${o} belongs to another assistant${nome === null ? "" : `, "${nome}"`}. Nothing was changed. ${
    o === "chat"
      ? "Ask the user to say it there themselves, or launch a bot of your own for the work."
      : "Launch the bot in your own folder or in one of the user's projects, or ask the user to give this to that assistant."
  }`;
const daPessoa =
  "This chat is the user's own, so an assistant does not edit its queue, answer its questions or merge into it. Nothing was changed. Write to it with t3_thread_send, or tell the user what you would answer.";

/** Why an assistant may not make this call; null when it may. Folders and chats of others are out. */
export const recusaDoDono = Effect.fn("JocaAssistentes.recusaDoDono")(function* (
  ferramenta: string,
  payload: unknown,
  scope: Quem,
): Effect.fn.Return<string | null> {
  const quem = quemChama(scope);
  const donos = yield* Donos;
  if (quem === undefined || donos === undefined || !Predicate.isReadonlyObject(payload))
    return null;
  const args = payload as Readonly<Record<string, unknown>>;
  const acao = args.action;
  if (ferramenta === "t3_workflow") {
    return typeof acao === "string" && FLUXO_QUE_LE.has(acao) ? null : doFluxo;
  }
  if (SO_LEEM.test(ferramenta) || (typeof acao === "string" && ACOES_QUE_LEEM.has(acao))) {
    return null;
  }
  const noutraMaquina =
    typeof args.environmentId === "string" && args.environmentId !== scope.environmentId;
  // The other machine checks its own chats; it must hear which assistant this is.
  if (noutraMaquina) return quem.assistantId === null ? semLeitura : null;

  const nomeDe = (id: AssistantId | null, ambiente: EnvironmentId | null) =>
    id === null || ambiente !== null
      ? Effect.succeed(null)
      : donos.obter(id).pipe(
          Effect.map((dono) => dono.name),
          Effect.orElseSucceed(() => null),
        );
  const { fios, projetos, caminhos } = alvosDe(args);
  for (const { campo, id } of fios) {
    if (id === scope.thread?.threadId) continue;
    const dono = yield* donos.donoDoFio(id);
    // No such chat here: the tool says it better.
    if (dono === null || mesmo(dono, quem)) continue;
    if (dono.tipo === "assistente") {
      return dono.assistantId === null
        ? semLeitura
        : deOutro("chat", yield* nomeDe(dono.assistantId, dono.environmentId));
    }
    // A fork only reads its source.
    const soCopia = ferramenta === "t3_thread_transfer" && campo === "threadId";
    if (FALAM_PELA_PESSOA.has(ferramenta) && !soCopia) return daPessoa;
  }
  for (const onde of [
    ...projetos.map((projectId) => ({ projectId })),
    ...caminhos.map((caminho) => ({ caminho })),
  ]) {
    const dono = yield* donos.donoDaPasta(onde).pipe(Effect.orElseSucceed(() => "?" as const));
    if (dono === "?") return semLeitura;
    if (dono === null) continue;
    if (dono.id !== quem.assistantId || quem.assistantEnvironmentId !== null) {
      return deOutro("folder", dono.name);
    }
  }
  return null;
});
