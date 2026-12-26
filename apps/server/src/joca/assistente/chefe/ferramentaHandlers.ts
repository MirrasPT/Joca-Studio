// JOCA: JOCA-CHEFE — o que `joca_overview` faz: lê os projetos e os chats desta máquina pelos
// serviços e os das máquinas ligadas pelo `PeerMcpClient` (30 s cada, 4 de cada vez), e monta o
// texto. Uma máquina que não responde fica «sem ligação» (Lei 1).
import {
  // JOCA: JOCA-V2
  CommandId,
  type EnvironmentId,
  // JOCA: JOCA-V2
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
  OrchestratorMcpThreadListResult,
  Project,
  // JOCA: JOCA-V2
  ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { newProjectFolderName } from "@t3tools/shared/path";
import * as NodeOS from "node:os";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../../../config.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import { ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import * as OrchestratorMcpService from "../../../mcp/OrchestratorMcpService.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../../peer/PeerMcpClient.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { SecretRequests } from "../../../secrets/SecretRequests.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { lerConexoes, textoDasConexoes } from "../../conexoes/JocaConexoes.ts";
import { JocaRegisto } from "../reg/tipos.ts";
import { eChatDoDono, eChatPrincipalDoJoca } from "../rotinas/ferramenta.ts";
import { chatPrincipalDoJoca, procurarProjetoDoJoca } from "../rotinas/projeto.ts";
import { lidoDaShell } from "../rotinas/verificacoes/trabalhadores.ts";
import { consultarGmail, enviarGmail, mudarGmail, pesquisarGmail } from "./consultas.ts";
// JOCA: TAREFAS
import {
  dominioDe,
  guardarLigacao,
  type Ligacao,
  lerLigacao,
  prepararLigacao,
} from "../../tarefas/ligacao.ts";
import { cartaoDaFicha } from "../../tarefas/avisos.ts";
import { consultarTarefas, type MetodoDeTarefas, pedirAoServico } from "../../tarefas/pedidos.ts";
import { linguaDaPessoa } from "../../gasto/frases.ts";
import { JocaOverviewToolkit } from "./ferramenta.ts";
import { JocaChefe } from "./JocaChefe.ts";
import { type MaquinaNoPanorama, textoDoEstudio } from "./panorama.ts";
import { pastaMaeFrequente, pastaProibida } from "./projetoNovo.ts";

const SO_NO_JOCA = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "joca_overview is only for the owner's chats, not subagents or routines.",
});
const consultaFalhou = (message: string) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message });
const consultaNegada = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "joca_consult is only for JOCA's main chat.",
});
// JOCA: JOCA-V2
const pedidoInvalido = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const PEER_TEMPO = "30 seconds";
const LIMITES = { runtimeMode: "approval-required", interactionMode: "default" } as const;
const ListaDeProjetos = Schema.Struct({ projects: Schema.Array(Project) });

const semLigacao = (link: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}): MaquinaNoPanorama => ({
  label: link.label,
  environmentId: link.environmentId,
  ligada: false,
  projetos: [],
  fios: [],
});

export const layer = McpToolAccess.toLayer(
  JocaOverviewToolkit,
  Effect.gen(function* () {
    const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
    // Required, so a server put together without it does not compile.
    const orchestrator = yield* OrchestratorMcpService.OrchestratorMcpService;
    const ambiente = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
    const links = yield* Effect.serviceOption(PeerLinks.PeerLinks);
    const peer = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
    const secrets = yield* Effect.serviceOption(ServerSecretStore);
    const requests = yield* Effect.serviceOption(SecretRequests);
    const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
    const path = yield* Effect.serviceOption(Path.Path);
    const http = yield* Effect.serviceOption(HttpClient.HttpClient);
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    // JOCA: JOCA-V2
    const chefe = yield* Effect.serviceOption(JocaChefe);
    const registo = yield* Effect.serviceOption(JocaRegisto);
    const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    const random = yield* Effect.serviceOption(SecureRandom.SecureRandom);
    // Without the services (a test server) there is no JOCA project to leave out.
    const idDoJoca = yield* procurarProjetoDoJoca;

    const exigirChatPrincipal = Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      if (!eChatPrincipalDoJoca(scope) || scope.thread === undefined) return yield* consultaNegada;
      const projectId = yield* idDoJoca;
      if (Option.isNone(projectId)) return yield* consultaNegada;
      const threads = yield* ThreadManagementService;
      const { threads: shells } = yield* threads
        .getShellSnapshot({ projectId: projectId.value })
        .pipe(Effect.mapError(() => consultaFalhou("Could not verify JOCA's main chat.")));
      const threadId = scope.thread.threadId;
      if (chatPrincipalDoJoca(shells)?.id !== threadId) return yield* consultaNegada;
      return { threads, threadId, projectId: projectId.value };
    });

    // JOCA: JOCA-V2 — this machine's shells add the pending request, unread state and last message.
    const comShells = Effect.fn("JocaOverview.comShells")(function* (
      fios: ReadonlyArray<MaquinaNoPanorama["fios"][number]>,
    ) {
      if (fios.length === 0) return fios;
      const threads = yield* ThreadManagementService;
      const shells = yield* threads
        .getShellSnapshot({ threadIds: fios.map((fio) => fio.threadId) })
        .pipe(
          Effect.map((snapshot) => new Map(snapshot.threads.map((shell) => [shell.id, shell]))),
          Effect.catch((cause) =>
            Effect.logWarning("joca_overview could not read thread shells", { cause }).pipe(
              Effect.as(new Map<string, OrchestrationV2ThreadShell>()),
            ),
          ),
        );
      return fios.map((fio) => {
        const shell = shells.get(fio.threadId);
        if (shell === undefined) return fio;
        const visitado = shell.lastVisitedAt;
        return {
          ...fio,
          pendente: lidoDaShell(shell).pedido?.tipo ?? null,
          porLer:
            visitado == null ||
            DateTime.toEpochMillis(visitado) < DateTime.toEpochMillis(shell.updatedAt),
          ultimaMensagem:
            shell.latestVisibleMessage?.role === "assistant"
              ? shell.latestVisibleMessage.text
              : null,
        };
      });
    });

    const local = Effect.fn("JocaOverview.local")(function* (
      scope: McpInvocationContext.McpInvocationScope,
    ) {
      const label = Option.isSome(ambiente)
        ? yield* ambiente.value.getDescriptor.pipe(
            Effect.map((descritor) => descritor.label),
            Effect.orElseSucceed(() => "esta máquina"),
          )
        : "esta máquina";
      if (Option.isNone(projects)) {
        return { label, environmentId: null, ligada: false, projetos: [], fios: [] };
      }
      const joca = yield* idDoJoca;
      const eDoJoca = (projectId: string) => Option.isSome(joca) && projectId === joca.value;
      const pagina = yield* projects.value.listPage({ cursor: 0, limit: 100 }).pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line t3code/require-error-cause -- JOCA: wire error with no cause field; the detail says what failed
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "Could not list this machine's projects.",
            }),
        ),
      );
      const lista = yield* orchestrator.listThreads(scope, {
        allProjects: true,
        limit: 100,
      });
      const fios = lista.threads.filter((fio) => !eDoJoca(fio.projectId));
      return {
        label,
        environmentId: null,
        ligada: true,
        projetos: pagina.projects.filter((projeto) => !eDoJoca(projeto.id)),
        fios: yield* comShells(fios),
      } satisfies MaquinaNoPanorama;
    });

    const remota = (link: { readonly environmentId: EnvironmentId; readonly label: string }) =>
      Option.isNone(peer)
        ? Effect.succeed(semLigacao(link))
        : Effect.all([
            peer.value.call({
              environmentId: link.environmentId,
              tool: "t3_project_list",
              arguments: { limit: 100 },
              limits: LIMITES,
              success: ListaDeProjetos,
            }),
            peer.value.call({
              environmentId: link.environmentId,
              tool: "t3_thread_list",
              arguments: { allProjects: true, limit: 100 },
              limits: LIMITES,
              success: OrchestratorMcpThreadListResult,
            }),
          ]).pipe(
            Effect.timeout(PEER_TEMPO),
            Effect.map(([lista, fios]): MaquinaNoPanorama => ({
              label: link.label,
              environmentId: link.environmentId,
              ligada: true,
              projetos: lista.projects,
              fios: fios.threads,
            })),
            Effect.catchCause((cause) =>
              Effect.logWarning("joca_overview could not read a linked machine", {
                environmentId: link.environmentId,
                cause,
              }).pipe(Effect.as(semLigacao(link))),
            ),
          );

    const outras = Effect.gen(function* () {
      if (Option.isNone(links) || links.value.disabled !== undefined) return [];
      const lista = yield* links.value.list.pipe(Effect.orElseSucceed(() => []));
      return yield* Effect.forEach(
        lista,
        (link) => (link.status === "reachable" ? remota(link) : Effect.succeed(semLigacao(link))),
        { concurrency: 4 },
      );
    });

    // JOCA: JOCA-V2 — a folder inside the parent the owner set, or where most projects live.
    const criarProjeto = Effect.fn("JocaOverview.criarProjeto")(function* (input: {
      readonly name: string;
      readonly parentDir?: string | undefined;
      readonly allowExisting?: boolean | undefined;
    }) {
      if (
        Option.isNone(projects) ||
        Option.isNone(fs) ||
        Option.isNone(path) ||
        Option.isNone(random)
      ) {
        return yield* consultaFalhou("Creating projects is unavailable on this server.");
      }
      const caminhos = path.value;
      const joca = yield* idDoJoca;
      const proprias = Option.isSome(config) ? [config.value.baseDir] : [];
      const definida = Option.isSome(settings)
        ? yield* settings.value.getSettings.pipe(
            Effect.map((atuais) => atuais.jocaDefaultProjectsDir),
            Effect.orElseSucceed(() => null),
          )
        : null;
      const frequente = Effect.gen(function* () {
        const pagina = yield* projects.value
          .listPage({ cursor: 0, limit: 200 })
          .pipe(Effect.mapError(() => consultaFalhou("Could not list this machine's projects.")));
        return pastaMaeFrequente(
          pagina.projects
            .filter(
              (projeto) =>
                !projeto.archivedAt && !(Option.isSome(joca) && projeto.id === joca.value),
            )
            .map((projeto) => projeto.workspaceRoot),
          proprias,
        );
      });
      const mae = input.parentDir ?? definida ?? (yield* frequente);
      if (mae === null) {
        return yield* pedidoInvalido(
          "There is no folder for new projects yet. Ask the owner where to create it and pass parentDir.",
        );
      }
      if (!caminhos.isAbsolute(mae)) return yield* pedidoInvalido("parentDir must be absolute.");
      const workspaceRoot = caminhos.join(caminhos.resolve(mae), newProjectFolderName(input.name));
      if (pastaProibida(workspaceRoot, NodeOS.homedir(), proprias)) {
        return yield* pedidoInvalido(
          `${workspaceRoot} is a system or Joca Studio folder. Pick another parentDir with the owner.`,
        );
      }
      const registado = yield* projects.value
        .getByWorkspaceRoot(workspaceRoot)
        .pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(registado)) {
        const { id, title } = registado.value;
        return {
          projectId: id,
          workspaceRoot: registado.value.workspaceRoot,
          title,
          created: false,
        };
      }
      if (input.allowExisting !== true) {
        const conteudo = yield* fs.value
          .readDirectory(workspaceRoot)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
        if (conteudo.length > 0) {
          return yield* pedidoInvalido(
            `${workspaceRoot} already exists and has files. Ask the owner; with a yes, call again with allowExisting: true.`,
          );
        }
      }
      const id = yield* random.value.uuidV4().pipe(Effect.orDie);
      const projeto = yield* projects.value
        .create({
          commandId: CommandId.make(`joca-projeto:${id}`),
          projectId: ProjectId.make(id),
          title: input.name,
          workspaceRoot,
          createWorkspaceRootIfMissing: true,
        })
        .pipe(Effect.mapError((error) => consultaFalhou(error.message)));
      return {
        projectId: projeto.id,
        workspaceRoot: projeto.workspaceRoot,
        title: projeto.title,
        created: true,
      };
    });

    // JOCA: JOCA-V2
    const ESTADO_DO_TRABALHADOR: Record<string, string> = {
      working: "a trabalhar",
      waiting: "à espera do dono",
      done: "acabou",
      failed: "com erro",
      stalled: "parado",
      unknown: "desconhecido",
    };
    const gerirTrabalhadores = Effect.fn("JocaOverview.gerirTrabalhadores")(function* (
      input:
        | { readonly action: "list" }
        | {
            readonly action: "dismiss";
            readonly threadId: ThreadId;
            readonly environmentId?: EnvironmentId | undefined;
          }
        | { readonly action: "answer"; readonly threadId: ThreadId; readonly message: string },
    ) {
      if (Option.isNone(chefe)) return yield* consultaFalhou("JOCA's workers are unavailable.");
      if (input.action === "list") {
        const lista = yield* chefe.value.paraAtividade;
        if (lista.length === 0) return { text: "No workers." };
        return {
          text: lista
            .map((t) => {
              const onde = t.environmentId === null ? "" : `, environmentId: ${t.environmentId}`;
              return `«${t.title}» [threadId: ${t.threadId}${onde}] ${ESTADO_DO_TRABALHADOR[t.state] ?? t.state}. Tarefa: «${t.task}»`;
            })
            .join("\n"),
        };
      }
      if (input.action === "dismiss") {
        // JOCA: PROATIVIDADE — the same removal as the pill's ×.
        const tirado = yield* chefe.value.dispensar({
          environmentId: input.environmentId ?? null,
          threadId: input.threadId,
        });
        return { text: tirado !== null ? "Dismissed." : "That worker was not on the list." };
      }
      const trabalhador = (yield* chefe.value.paraAtividade).find(
        (t) => t.environmentId === null && t.threadId === input.threadId,
      );
      if (trabalhador === undefined) {
        return yield* pedidoInvalido(
          "Not one of your workers on this machine. For a linked machine use t3_thread_send with its environmentId.",
        );
      }
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const enviado = yield* orchestrator.sendToThread(scope, {
        threadId: input.threadId,
        message: input.message,
        mode: "auto",
      });
      if (Option.isSome(registo)) {
        yield* registo.value.registar({
          origin: { type: "watch" },
          kind: "watch",
          action: `passou ao trabalhador «${trabalhador.title}» a resposta do dono`,
          actionKind: null,
          result: "sent",
          threadId: input.threadId,
        });
      }
      return { text: `Sent to «${trabalhador.title}» (${enviado.delivery}).` };
    });

    // JOCA: TAREFAS — every call reads the connection again, so disconnecting ends it at once.
    const comServico = Effect.fn("JocaChefe.comServico")(function* <E>(
      usar: (ligacao: Ligacao) => Effect.Effect<string, E, HttpClient.HttpClient>,
    ) {
      if (Option.isNone(http) || Option.isNone(secrets)) {
        return yield* consultaFalhou("The task service is unavailable on this server.");
      }
      const ligacao = yield* lerLigacao.pipe(
        Effect.provideService(ServerSecretStore, secrets.value),
        Effect.mapError((error) => consultaFalhou(error.message)),
      );
      if (Option.isNone(ligacao)) {
        return yield* consultaFalhou(
          "No task service is connected: call save_tasks_credential with its name and address.",
        );
      }
      const text = yield* usar(ligacao.value).pipe(
        Effect.provideService(HttpClient.HttpClient, http.value),
        Effect.mapError((error) =>
          consultaFalhou(error instanceof Error ? error.message : "The task service failed."),
        ),
      );
      return { text };
    });
    const pedir = (input: {
      readonly method: MetodoDeTarefas;
      readonly path: string;
      readonly body?: unknown;
    }) => comServico((ligacao) => pedirAoServico(ligacao, input.method, input.path, input.body));

    const guardarCredencial = Effect.fnUntraced(function* (
      chat: Effect.Success<typeof exigirChatPrincipal>,
      input: { readonly name?: string | undefined; readonly address?: string | undefined },
    ) {
      if (Option.isNone(requests) || Option.isNone(secrets)) {
        return yield* consultaFalhou("JOCA's credential store is unavailable on this server.");
      }
      const comCofre = <A, E>(efeito: Effect.Effect<A, E, ServerSecretStore>) =>
        efeito.pipe(
          Effect.provideService(ServerSecretStore, secrets.value),
          Effect.mapError((error) =>
            consultaFalhou(error instanceof Error ? error.message : "Could not save it."),
          ),
        );
      // A bad name or another address is refused before the person is asked for anything.
      const { nome, endereco } = yield* comCofre(
        prepararLigacao({ nome: input.name, endereco: input.address }),
      );
      const lingua = Option.isNone(settings)
        ? "pt"
        : yield* settings.value.getSettings.pipe(
            Effect.map(linguaDaPessoa),
            Effect.orElseSucceed(() => "pt" as const),
          );
      // The card is the server's own, so the domain it shows is where the token will go.
      const cartao = yield* orchestrator.requestSecret(
        yield* McpInvocationContext.McpInvocationContext,
        cartaoDaFicha(lingua, nome, dominioDe(endereco)),
      );
      if (!("secretRef" in cartao)) {
        const nota = "note" in cartao ? ` ${cartao.note}` : "";
        return { text: `Nothing was connected: the token card ended ${cartao.status}.${nota}` };
      }
      const ficha = yield* requests.value
        .consume({ ref: cartao.secretRef, projectId: chat.projectId })
        .pipe(Effect.mapError((error) => consultaFalhou(error.message)));
      const ligacao = yield* comCofre(guardarLigacao({ nome, endereco, ficha }));
      return { text: `Connected «${ligacao.nome}». tasks_list and tasks_request use it.` };
    });

    return {
      joca_overview: McpToolAccess.reads(() =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          // JOCA: FERRAMENTAS-PARA-TODOS
          if (!eChatDoDono(scope)) return yield* SO_NO_JOCA;
          const maquinas = [yield* local(scope), ...(yield* outras)];
          return { text: textoDoEstudio(maquinas, DateTime.toDateUtc(yield* DateTime.now)) };
        }),
      ),
      joca_consult: McpToolAccess.either(
        (input) => input.action !== "gmail_send" && input.action !== "gmail_change",
        McpToolAccess.reads((input) =>
          Effect.gen(function* () {
            yield* exigirChatPrincipal;
            if (Option.isNone(fs) || Option.isNone(path)) {
              return yield* consultaFalhou("JOCA's consultations are unavailable on this server.");
            }
            const consulta = Effect.gen(function* () {
              // JOCA: CONEXOES — names and states only; the snapshot never carries a secret.
              if (input.action === "connections") {
                if (Option.isNone(settings) || Option.isNone(secrets) || Option.isNone(spawner)) {
                  return yield* consultaFalhou("Connections are unavailable on this server.");
                }
                const conexoes = yield* lerConexoes().pipe(
                  Effect.provideService(ServerSettings.ServerSettingsService, settings.value),
                  Effect.provideService(ServerSecretStore, secrets.value),
                  Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner.value),
                  Effect.mapError((error) => consultaFalhou(error.message)),
                );
                const atuais = yield* settings.value.getSettings.pipe(
                  Effect.mapError(() => consultaFalhou("Could not read the settings.")),
                );
                return textoDasConexoes(conexoes, atuais.mcpServers);
              }
              if (
                input.action === "gmail_send" ||
                input.action === "gmail_change" ||
                Option.isNone(spawner)
              ) {
                return yield* consultaFalhou("Gmail is unavailable on this server.");
              }
              const email =
                input.action === "gmail_search"
                  ? pesquisarGmail(input.account, input.query, input.pageToken)
                  : consultarGmail(input.account, input.id);
              return yield* email.pipe(
                Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner.value),
              );
            });
            const text = yield* consulta.pipe(
              Effect.provideService(FileSystem.FileSystem, fs.value),
              Effect.provideService(Path.Path, path.value),
              Effect.mapError((error) => consultaFalhou(error.message)),
            );
            return { text };
          }),
        ),
        McpToolAccess.writes((input) =>
          Effect.gen(function* () {
            yield* exigirChatPrincipal;
            if (input.action !== "gmail_send" && input.action !== "gmail_change") {
              return yield* consultaFalhou("Expected gmail_send or gmail_change.");
            }
            if (Option.isNone(spawner) || Option.isNone(fs) || Option.isNone(path)) {
              return yield* consultaFalhou("Gmail is unavailable on this server.");
            }
            const email =
              input.action === "gmail_send"
                ? enviarGmail(input.account, input)
                : mudarGmail(input.account, input.ids, input.change);
            const text = yield* email.pipe(
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner.value),
              Effect.provideService(FileSystem.FileSystem, fs.value),
              Effect.provideService(Path.Path, path.value),
              Effect.mapError((error) => consultaFalhou(error.message)),
            );
            return { text };
          }),
        ),
      ),
      // JOCA: TAREFAS
      tasks_list: McpToolAccess.reads(() =>
        exigirChatPrincipal.pipe(Effect.andThen(comServico(consultarTarefas))),
      ),
      tasks_request: McpToolAccess.either(
        (input) => input.method === "GET",
        McpToolAccess.reads((input) => exigirChatPrincipal.pipe(Effect.andThen(pedir(input)))),
        McpToolAccess.writes((input) => exigirChatPrincipal.pipe(Effect.andThen(pedir(input)))),
      ),
      save_tasks_credential: McpToolAccess.writes((input) =>
        exigirChatPrincipal.pipe(Effect.flatMap((chat) => guardarCredencial(chat, input))),
      ),
      // JOCA: JOCA-V2
      joca_project_create: McpToolAccess.writes((input) =>
        exigirChatPrincipal.pipe(Effect.andThen(criarProjeto(input))),
      ),
      // JOCA: JOCA-V2
      joca_worker_manage: McpToolAccess.either(
        (input) => input.action === "list",
        McpToolAccess.reads((input) =>
          exigirChatPrincipal.pipe(Effect.andThen(gerirTrabalhadores(input))),
        ),
        McpToolAccess.writes((input) =>
          exigirChatPrincipal.pipe(Effect.andThen(gerirTrabalhadores(input))),
        ),
      ),
    };
  }),
);
