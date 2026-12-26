// JOCA: JOCA-CHEFE — o trabalhador de fundo do chefe. De 2 em 2 minutos, só enquanto houver
// trabalhadores do JOCA e só na casa do JOCA, lê o estado deles (Lei 2) e, a cada fim, pede ao chat
// do JOCA que leia, confirme e resuma; a resposta dele vira um aviso. Nunca manda «continua».
import {
  CommandId,
  type EnvironmentId,
  // JOCA: PROATIVIDADE
  JOCA_PROACTIVITY_DEFAULT,
  type JocaProactivity,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpThreadListResult,
  // JOCA: BARRA-CHATS
  OrchestratorMcpThreadReadResult,
  type ProjectId,
  type RunId,
  type ThreadId,
  jocaPersonSettings,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../../config.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../../peer/PeerMcpClient.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import { forkParked } from "../../../serverActivation.ts";
// JOCA: PROATIVIDADE
import * as ServerSettings from "../../../serverSettings.ts";
import { JocaAssistentes } from "../../assistentes/JocaAssistentes.ts";
import { proatividadeDoFio } from "../../assistentes/proatividade.ts";
import { tudoParado } from "../../copias/espera.ts";
import { jocaViveNoutraMaquina } from "../casa.ts";
import { diaDaUltimaHora, eventosNaUltimaHora, resumosNaUltimaHora } from "../proatividade.ts";
import { JocaRegisto } from "../reg/tipos.ts";
import { emSilencio } from "@t3tools/shared/jocaSilencio";
import * as JocaAvisos from "../rotinas/avisos/JocaAvisos.ts";
import { chatPrincipalDoJoca, idDoProjetoDoJoca } from "../rotinas/projeto.ts";
import type { AvisoNovo } from "../rotinas/tipos.ts";
import {
  avisosDaVigia,
  comOPedido,
  compararTrabalhadores,
  lerEstadoDaVigia,
  lidoDaShell,
  lidoDoDetalhe,
  lidoDoPeer,
  type MudancaNaVigia,
  type TrabalhadorLido,
} from "../rotinas/verificacoes/trabalhadores.ts";
import { JocaChefe } from "./JocaChefe.ts";
import { avisoDoResumo, avisoSemResumo, podeResumir, textoDasNovidades } from "./resumo.ts";
import {
  type FicheiroDoChefe,
  JOCA_CHEFE_PARADO_MIN,
  JOCA_CHEFE_PEDIDOS_MAX,
  JOCA_CHEFE_PREFIXO_RESUMO,
  JOCA_CHEFE_RESUMO_ESPERA_MS,
  JOCA_CHEFE_VARREDURA,
  type PedidoDeResumo,
  type Trabalhador,
  validadeDoTrabalhador,
  VIGIA_VAZIA,
} from "./tipos.ts";

const PEER_TEMPO = "30 seconds";
const FINAIS: ReadonlySet<string> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

// JOCA: PROATIVIDADE — which changes wake JOCA's chat, from the owner's `jocaProactivity`.
// A finish follows wakeOnWorkerDone; a doubt, an error or a stall follow wakeOnWorkerBlocked.
// Passive wakes nothing; quiet hours keep everything but a doubt (the urgent one) out.
interface OpcoesDoChefe {
  readonly acordarAoAcabar: boolean;
  readonly acordarEmBloqueio: boolean;
  readonly emSilencio: boolean;
  readonly porHora: number;
}
const opcoesDoChefe = (proatividade: JocaProactivity, silencio: boolean): OpcoesDoChefe => ({
  acordarAoAcabar: proatividade.level !== "passive" && proatividade.wakeOnWorkerDone,
  acordarEmBloqueio: proatividade.level !== "passive" && proatividade.wakeOnWorkerBlocked,
  emSilencio: silencio,
  porHora: proatividade.maxProactivePerHour,
});
const acordaOJoca = (tipo: MudancaNaVigia["tipo"], opcoes: OpcoesDoChefe) =>
  tipo === "espera"
    ? opcoes.acordarEmBloqueio
    : !opcoes.emSilencio && (tipo === "acabou" ? opcoes.acordarAoAcabar : opcoes.acordarEmBloqueio);

type Novidade = { readonly t: Trabalhador; readonly mudanca: MudancaNaVigia };

type Leitura = {
  readonly lidos: ReadonlyArray<TrabalhadorLido>;
  /** Linked machines whose workers could not be read: they stay «unknown» (Lei 3). */
  readonly semLigacao: ReadonlyArray<EnvironmentId>;
};

// JOCA: JOCA-V2 — what the owner already did with a worker's thread, read from its local shell.
// «fora»: deleted, or put away as settled by the owner, so it leaves the list. «visto»: the owner
// wrote in it after JOCA launched it, or opened it after its last change, so JOCA does not summarise.
function tratadoPeloDono(
  shell: OrchestrationV2ThreadShell,
  lancadoEm: string,
): "fora" | "visto" | null {
  if (shell.deletedAt !== null || shell.settledOverride === "settled") return "fora";
  const escrito = shell.latestUserAuthoredMessageAt;
  if (escrito != null && DateTime.toEpochMillis(escrito) > Date.parse(lancadoEm)) return "visto";
  const visitado = shell.lastVisitedAt;
  if (
    visitado != null &&
    FINAIS.has(shell.status) &&
    DateTime.toEpochMillis(visitado) >= DateTime.toEpochMillis(shell.updatedAt)
  ) {
    return "visto";
  }
  return null;
}

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const chefe = yield* JocaChefe;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const registo = yield* JocaRegisto;
  const projects = yield* ProjectService.ProjectService;
  const random = yield* SecureRandom.SecureRandom;
  const idDoJoca = yield* idDoProjetoDoJoca;
  // JOCA: PROATIVIDADE
  const definicoes = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  // Required, so a server put together without it does not compile.
  const assistentes = Option.some(yield* JocaAssistentes);
  const links = yield* Effect.serviceOption(PeerLinks.PeerLinks);
  const peer = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
  const contexto = yield* Effect.context<
    ServerConfig.ServerConfig | Path.Path | FileSystem.FileSystem
  >();
  const noutraMaquina = Effect.provideContext(jocaViveNoutraMaquina, contexto);
  // The sweep and the summary events both rewrite the file's requests; one at a time.
  const cadeado = yield* Semaphore.make(1);

  const criarAviso = (novo: AvisoNovo) =>
    avisos.criar(novo).pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.logWarning("JOCA could not create a notice", { detail: error.detail }),
      ),
    );

  const lerLocais = (lista: ReadonlyArray<Trabalhador>) =>
    Effect.forEach(
      lista,
      (t) =>
        threads.getThreadShell(t.threadId).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("JOCA could not read a worker", {
              threadId: t.threadId,
              cause,
            }).pipe(Effect.as(null)),
          ),
        ),
      { concurrency: 4 },
    ).pipe(
      // JOCA: JOCA-V2 — also says which workers the owner already dealt with.
      Effect.map((shells) => {
        const tratados = new Map<string, "fora" | "visto">();
        const lidos: Array<TrabalhadorLido> = [];
        shells.forEach((shell, i) => {
          if (shell === null) return;
          const t = lista[i]!;
          const tratado = tratadoPeloDono(shell, t.lancadoEm);
          if (tratado !== null) tratados.set(t.chave, tratado);
          if (shell.deletedAt === null) lidos.push(lidoDaShell(shell));
        });
        return { lidos, tratados };
      }),
    );

  const lerRemotos = Effect.fn("JocaChefeMotor.lerRemotos")(function* (
    lista: ReadonlyArray<Trabalhador>,
  ) {
    const porMaquina = new Map<EnvironmentId, Set<ThreadId>>();
    for (const t of lista) {
      if (t.environmentId === null) continue;
      const ids = porMaquina.get(t.environmentId) ?? new Set<ThreadId>();
      ids.add(t.threadId);
      porMaquina.set(t.environmentId, ids);
    }
    if (porMaquina.size === 0) return { lidos: [], semLigacao: [] } satisfies Leitura;
    const todas = [...porMaquina.keys()];
    if (Option.isNone(links) || Option.isNone(peer) || links.value.disabled !== undefined) {
      return { lidos: [], semLigacao: todas } satisfies Leitura;
    }
    const lista2 = yield* links.value.list.pipe(Effect.orElseSucceed(() => []));
    const respostas = yield* Effect.forEach(
      todas,
      (environmentId) => {
        const link = lista2.find(
          (item) => item.environmentId === environmentId && item.status === "reachable",
        );
        if (link === undefined) return Effect.succeed({ lidos: [], semLigacao: environmentId });
        const ids = porMaquina.get(environmentId)!;
        const limits = { runtimeMode: "approval-required", interactionMode: "default" } as const;
        // BARRA-CHATS: the list leaves out archived threads; those are read one by one, and one
        // that cannot be read stays unread this sweep.
        const lerArquivados = (faltam: ReadonlyArray<ThreadId>) =>
          Effect.forEach(
            faltam,
            (threadId) =>
              peer.value
                .call({
                  environmentId,
                  tool: "t3_thread_read",
                  arguments: { threadId, limit: 1, runLimit: 1 },
                  limits,
                  success: OrchestratorMcpThreadReadResult,
                })
                .pipe(
                  Effect.timeout(PEER_TEMPO),
                  Effect.map((resultado) => [lidoDoDetalhe(link, resultado.thread)]),
                  Effect.catchCause((cause) =>
                    Effect.logWarning(
                      "JOCA could not read an archived worker on a linked machine",
                      {
                        environmentId,
                        threadId,
                        cause,
                      },
                    ).pipe(Effect.as([])),
                  ),
                ),
            { concurrency: 4 },
          ).pipe(Effect.map((listas) => listas.flat()));
        return peer.value
          .call({
            environmentId,
            tool: "t3_thread_list",
            arguments: { allProjects: true, limit: 100 },
            limits,
            success: OrchestratorMcpThreadListResult,
          })
          .pipe(
            Effect.timeout(PEER_TEMPO),
            Effect.flatMap((resultado) => {
              const listados = resultado.threads.filter((item) => ids.has(item.threadId));
              const vistos = new Set(listados.map((item) => item.threadId));
              return lerArquivados([...ids].filter((id) => !vistos.has(id))).pipe(
                Effect.map((arquivados) => ({
                  lidos: [...listados.map((item) => lidoDoPeer(link, item)), ...arquivados],
                  semLigacao: null,
                })),
              );
            }),
            Effect.catchCause((cause) =>
              Effect.logWarning("JOCA could not read its workers on a linked machine", {
                environmentId,
                cause,
              }).pipe(Effect.as({ lidos: [], semLigacao: environmentId })),
            ),
          );
      },
      { concurrency: 4 },
    );
    return {
      lidos: respostas.flatMap((r) => r.lidos),
      semLigacao: respostas.flatMap((r) => (r.semLigacao === null ? [] : [r.semLigacao])),
    } satisfies Leitura;
  });

  const nomeDoProjeto = (t: Trabalhador) =>
    t.environmentId !== null || t.projectId === null
      ? Effect.succeed(null)
      : projects.getById(t.projectId).pipe(
          Effect.map(Option.match({ onNone: () => null, onSome: (project) => project.title })),
          Effect.orElseSucceed(() => null),
        );

  const chatDoJoca = Effect.gen(function* () {
    const projeto = yield* idDoJoca;
    if (Option.isNone(projeto)) return null;
    const { threads: shells } = yield* threads.getShellSnapshot({ projectId: projeto.value });
    const chat = chatPrincipalDoJoca(shells);
    return chat === null ? null : { projectId: projeto.value, threadId: chat.id };
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("JOCA could not find its own chat", { cause }).pipe(Effect.as(null)),
    ),
  );

  // JOCA: JOCA-V2 — one message for every worker of the sweep. Null when it could not go (the
  // watch's notices go instead); otherwise the summaries to await, none for a doubt.
  const pedirResumo = Effect.fn("JocaChefeMotor.pedirResumo")(function* (
    novidades: ReadonlyArray<Novidade>,
    chat: { readonly projectId: ProjectId; readonly threadId: ThreadId },
    em: string,
  ) {
    const id = `${JOCA_CHEFE_PREFIXO_RESUMO}${yield* random.uuidV4().pipe(Effect.orDie)}`;
    const comProjeto = yield* Effect.forEach(novidades, (novidade) =>
      nomeDoProjeto(novidade.t).pipe(Effect.map((projeto) => ({ ...novidade, projeto }))),
    );
    const enviado = yield* threads
      .sendToThread({
        projectId: chat.projectId,
        threadId: chat.threadId,
        commandId: CommandId.make(id),
        messageId: MessageId.make(id),
        text: textoDasNovidades(comProjeto),
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logWarning("JOCA could not ask its chat for a summary", {
            threadIds: novidades.map(({ t }) => t.threadId),
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
    const pedidos: Array<PedidoDeResumo> = [];
    for (const { t, mudanca } of novidades) {
      const titulo = t.titulo !== "" ? t.titulo : mudanca.fio.titulo;
      yield* registo.registar({
        origin: { type: "watch" },
        kind: "watch",
        action: `pediu ao JOCA o resumo de «${titulo.slice(0, 120)}»`,
        actionKind: null,
        result: enviado ? "sent" : "failed",
        threadId: t.threadId,
      });
      if (mudanca.tipo === "espera") continue;
      pedidos.push({
        messageId: id,
        chave: t.chave,
        titulo,
        environmentId: t.environmentId,
        threadId: t.threadId,
        enviadoEm: em,
      });
    }
    return enviado ? pedidos : null;
  });

  // JOCA: PROATIVIDADE — the owner's profile and quiet hours now; without settings, the defaults.
  const lerOpcoes = Effect.fn("JocaChefeMotor.lerOpcoes")(function* (
    agora: Date,
    chat: ThreadId | null,
  ) {
    const daqui = chat === null ? null : yield* proatividadeDoFio(assistentes, chat);
    const settings = Option.isNone(definicoes)
      ? Option.none()
      : yield* definicoes.value.getSettings.pipe(Effect.option);
    if (Option.isNone(settings)) return opcoesDoChefe(daqui ?? JOCA_PROACTIVITY_DEFAULT, false);
    return opcoesDoChefe(
      daqui ?? settings.value.jocaProactivity,
      emSilencio(
        agora,
        jocaPersonSettings(settings.value.jocaPerson).jocaQuietHours,
        jocaPersonSettings(settings.value.jocaPerson).jocaQuietTimeZone ??
          JocaAvisos.fusoDoServidor(),
      ),
    );
  });
  // The routines' news in JOCA's chat count towards the same hourly limit.
  const eventosDasRotinas = (agoraMs: number) =>
    registo
      .desde(diaDaUltimaHora(agoraMs))
      .pipe(Effect.map((entradas) => eventosNaUltimaHora(entradas, agoraMs)));

  const varrerAgora = Effect.fn("JocaChefeMotor.varrer")(function* () {
    if (yield* noutraMaquina) return;
    if (yield* tudoParado(sql)) return;
    const agora = yield* DateTime.now;
    const agoraMs = DateTime.toEpochMillis(agora);
    const em = DateTime.formatIso(agora);
    const ficheiro = yield* chefe.lerFicheiro;

    const caducados = ficheiro.resumosPedidos.filter(
      (pedido) => agoraMs - Date.parse(pedido.enviadoEm) >= JOCA_CHEFE_RESUMO_ESPERA_MS,
    );
    for (const pedido of caducados) yield* criarAviso(avisoSemResumo(pedido));

    // JOCA: JOCA-V2 — 24 h once done, 72 h otherwise.
    const estadoAnterior = lerEstadoDaVigia(ficheiro.vigia);
    const validos = ficheiro.trabalhadores.filter(
      (t) =>
        agoraMs - Date.parse(t.atualizadoEm) <
        validadeDoTrabalhador(estadoAnterior?.fios[t.chave]?.estado),
    );
    if (validos.length === 0) {
      if (caducados.length > 0) yield* chefe.mudar((atual) => semPedidos(atual, caducados));
      return;
    }

    const locais = yield* lerLocais(validos.filter((t) => t.environmentId === null));
    const remotos = yield* lerRemotos(validos);
    const lidos = [...locais.lidos, ...remotos.lidos];
    const comparado = compararTrabalhadores(
      ficheiro.vigia ?? VIGIA_VAZIA,
      lidos,
      DateTime.toDateUtc(agora),
      JOCA_CHEFE_PARADO_MIN,
    );

    const porChave = new Map(validos.map((t) => [t.chave, t]));
    const chaveDe = (fio: TrabalhadorLido) => `${fio.environmentId ?? "local"}:${fio.threadId}`;
    // JOCA: PROATIVIDADE
    const principal = comparado.mudancas.length === 0 ? null : yield* chatDoJoca;
    const opcoes = yield* lerOpcoes(DateTime.toDateUtc(agora), principal?.threadId ?? null);
    const chat = comparado.mudancas.some((m) => acordaOJoca(m.tipo, opcoes)) ? principal : null;
    const naUltimaHora =
      chat === null
        ? 0
        : resumosNaUltimaHora(validos, agoraMs) + (yield* eventosDasRotinas(agoraMs));
    const novidades: Array<Novidade> = [];
    const soAvisos: Array<Novidade> = [];
    for (const mudanca of comparado.mudancas) {
      const t = porChave.get(chaveDe(mudanca.fio));
      if (t === undefined) continue;
      // JOCA: JOCA-V2 — the owner already saw or answered it: no summary, no notice.
      if (locais.tratados.has(t.chave)) continue;
      const acorda =
        chat !== null &&
        acordaOJoca(mudanca.tipo, opcoes) &&
        podeResumir(t, naUltimaHora, agoraMs, opcoes.porHora);
      if (acorda) novidades.push({ t, mudanca });
      // A doubt keeps its urgent notice, which answers in one tap.
      if (!acorda || mudanca.tipo === "espera") soAvisos.push({ t, mudanca });
    }
    const pedidos =
      novidades.length > 0 && chat !== null ? yield* pedirResumo(novidades, chat, em) : [];
    if (pedidos === null) {
      soAvisos.push(...novidades.filter(({ mudanca }) => mudanca.tipo !== "espera"));
    }
    for (const { t, mudanca } of soAvisos) {
      const fio = { ...mudanca.fio, titulo: t.titulo !== "" ? t.titulo : mudanca.fio.titulo };
      const comTexto = yield* comOPedido([{ ...mudanca, fio }]).pipe(
        Effect.provideService(ThreadManagementService, threads),
      );
      for (const aviso of avisosDaVigia(comTexto)) yield* criarAviso(aviso);
    }

    const anterior = lerEstadoDaVigia(ficheiro.vigia);
    const naLista = new Set(ficheiro.trabalhadores.map((t) => t.chave));
    const naoLidos = Object.fromEntries(
      Object.entries(anterior?.fios ?? {}).filter(
        ([chave]) => !(chave in comparado.estado.fios) && naLista.has(chave),
      ),
    );
    const vigia = {
      ...comparado.estado,
      // An unread machine keeps its marks, so a finish already summarised is not summarised again.
      fios: { ...naoLidos, ...comparado.estado.fios },
      semLigacao: remotos.semLigacao,
    };
    const lidoPorChave = new Map(lidos.map((fio) => [chaveDe(fio), fio]));
    const resumidos = new Set(pedidos === null ? [] : novidades.map(({ t }) => t.chave));
    yield* chefe.mudar((atual) => ({
      ...semPedidos(atual, caducados),
      // JOCA: JOCA-V2 — deleted or settled by the owner: out of the list.
      trabalhadores: atual.trabalhadores
        .filter((t) => locais.tratados.get(t.chave) !== "fora")
        // JOCA: a worker past its validity leaves the list. Kept, it lost its «done» mark and was
        // announced again every other sweep.
        .filter(
          (t) =>
            agoraMs - Date.parse(t.atualizadoEm) <
            validadeDoTrabalhador(vigia.fios[t.chave]?.estado),
        )
        .map((t) => {
          const fio = lidoPorChave.get(t.chave);
          return {
            ...t,
            titulo: t.titulo !== "" ? t.titulo : (fio?.titulo.slice(0, 120) ?? ""),
            projectId: t.projectId ?? fio?.projectId ?? null,
            maquina: t.maquina ?? fio?.maquina ?? null,
            resumos: resumidos.has(t.chave) ? [...t.resumos, em] : t.resumos,
          };
        }),
      vigia,
      resumosPedidos: [
        ...(pedidos ?? []),
        ...atual.resumosPedidos.filter((p) => !caducados.some((c) => c.messageId === p.messageId)),
      ].slice(0, JOCA_CHEFE_PEDIDOS_MAX),
    }));
  });

  const varrer = () =>
    cadeado
      .withPermits(1)(varrerAgora())
      .pipe(
        Effect.catchCause((cause) => Effect.logWarning("JOCA's worker sweep failed", { cause })),
      );

  const aoAcabarResumo = Effect.fn("JocaChefeMotor.aoAcabarResumo")(
    function* (threadId: ThreadId, runId: RunId, messageId: string, status: string) {
      const ficheiro = yield* chefe.lerFicheiro;
      // JOCA: JOCA-V2 — a grouped request holds one entry per worker.
      const pedidos = ficheiro.resumosPedidos.filter((p) => p.messageId === messageId);
      if (pedidos.length === 0) return;
      let texto = "";
      if (status === "completed") {
        const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
          messageRunIds: [runId],
          messageRoles: ["assistant"],
        });
        texto =
          messages
            .filter((message) => message.role === "assistant" && !message.streaming)
            .toSorted(
              (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
            )
            .at(-1)
            ?.text.trim() ?? "";
      }
      if (texto === "") {
        for (const pedido of pedidos) yield* criarAviso(avisoSemResumo(pedido));
      } else {
        yield* criarAviso(avisoDoResumo(pedidos, texto));
      }
      yield* chefe.mudar((atual) => semPedidos(atual, pedidos));
    },
    (effect, threadId) =>
      cadeado
        .withPermits(1)(effect)
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("JOCA could not report a worker's summary", { threadId, cause }),
          ),
        ),
  );

  const aoEvento = (event: OrchestrationV2DomainEvent) =>
    event.type === "run.updated" &&
    FINAIS.has(event.payload.status) &&
    event.payload.userMessageId.startsWith(JOCA_CHEFE_PREFIXO_RESUMO)
      ? aoAcabarResumo(
          event.threadId,
          event.payload.id,
          event.payload.userMessageId,
          event.payload.status,
        )
      : Effect.void;

  const start = Effect.fn("JocaChefeMotor.start")(function* () {
    yield* forkParked(Stream.runForEach(orchestrator.streamDomainEvents, aoEvento));
    yield* forkParked(varrer().pipe(Effect.repeat(Schedule.spaced(JOCA_CHEFE_VARREDURA))));
  });

  return { start, varrer, aoEvento };
});

const semPedidos = (
  ficheiro: FicheiroDoChefe,
  tirar: ReadonlyArray<PedidoDeResumo>,
): FicheiroDoChefe =>
  tirar.length === 0
    ? ficheiro
    : {
        ...ficheiro,
        resumosPedidos: ficheiro.resumosPedidos.filter(
          (p) => !tirar.some((t) => t.messageId === p.messageId),
        ),
      };

export const layer = Layer.effectDiscard(make.pipe(Effect.flatMap((motor) => motor.start())));
