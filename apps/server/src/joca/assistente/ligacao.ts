import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";

const JOCA_LIGACAO_PREFIXO = "joca-ligacao:";

/** What the agent does in a connection's first chat: one read-only call, so a sign-in asks for itself. */
function textoDaLigacao(server: string, label: string): string {
  return [
    `O dono acabou de ligar o servidor MCP «${server}» (${label}) em Definições → Ligações e skills.`,
    "Usa uma ferramenta só de leitura desse servidor (por exemplo, ver o perfil ou listar uma coisa) para confirmar que funciona.",
    "Se o servidor pedir início de sessão, diz numa frase ao dono para carregar em «Iniciar sessão» no aviso e espera.",
    "No fim diz em uma ou duas frases se ficou ligado e com que conta. Não faças mais nada.",
  ].join("\n");
}

/**
 * A new chat without a project that tries one MCP server. New, because a running agent session keeps
 * the servers it started with. Never an assistant's: trying a connection must not make one.
 */
export const abrirChatDeLigacao = Effect.fn("JocaLigacao.abrirChatDeLigacao")(function* <E>(input: {
  readonly projeto: Effect.Effect<{ readonly projectId: ProjectId }, E>;
  readonly server: string;
  readonly label: string;
}) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const { getProviders } = yield* ProviderRegistry.ProviderRegistry;

  const { projectId } = yield* input.projeto;
  const settings = yield* serverSettings.getSettings;
  const doProjeto = resolveProjectSettings(settings, projectId).settings;
  const id = yield* random.uuidV4();
  const threadId = ThreadId.make(id);
  yield* threads.dispatch({
    type: "thread.create",
    createdBy: "user",
    creationSource: "server",
    commandId: CommandId.make(`${JOCA_LIGACAO_PREFIXO}chat:${id}`),
    threadId,
    projectId,
    title: input.label,
    modelSelection:
      doProjeto.defaultModelSelection ??
      resolveTextGenerationModelSelection(settings, yield* getProviders),
    runtimeMode: doProjeto.defaultRuntimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    branch: null,
    worktreePath: null,
  });
  const mensagem = `${JOCA_LIGACAO_PREFIXO}${id}`;
  yield* threads.sendToThread({
    projectId,
    threadId,
    commandId: CommandId.make(mensagem),
    messageId: MessageId.make(mensagem),
    text: textoDaLigacao(input.server, input.label),
    attachments: [],
    mode: "queue",
    createdBy: "system",
    creationSource: "server",
  });
  return { projectId, threadId };
});
