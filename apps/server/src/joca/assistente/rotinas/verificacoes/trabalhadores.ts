// JOCA: ROT — a vigia dos trabalhadores: compara o estado dos fios com a corrida anterior e produz
// avisos, sem modelo. A única ação é «continuar», só com `autoNudgeStalled` ligado pelo dono, só
// neste servidor e nunca com um pedido pendente: nada aprova nem responde pelo dono.
// Nas outras máquinas só avisa (a lista não traz a classe do erro).
import {
  type JocaActionKind,
  eChatDoBot,
  type EnvironmentId,
  isListedThreadLineage,
  type JocaRoutineCheck,
  OrchestratorMcpThreadListResult,
  type OrchestrationV2ThreadShell,
  type OrchestratorMcpThreadListItem,
  // JOCA: BARRA-CHATS
  type OrchestratorMcpThreadDetail,
  type OrchestratorMcpThreadStatus,
  type ProjectId,
  type RuntimeRequestId,
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { ThreadManagementService } from "../../../../orchestration-v2/ThreadManagementService.ts";
import { comConfirmacao, pedidoPorLer } from "../../../avisos/pedido.ts";
import { JocaChefe } from "../../chefe/JocaChefe.ts";
import { classificarPedidoDoFornecedor } from "../../reg/regras/classificar.ts";
import * as PeerLinks from "../../../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../../../peer/PeerMcpClient.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import { ErroDaVerificacao } from "../regras.ts";
import type { AcaoDaVigia, AvisoNovo } from "../tipos.ts";
import type { ContextoDaVerificacao, ResultadoDaVerificacao } from "./index.ts";

const HORA_MS = 3_600_000;
const FIOS_MAX = 60;
const ACABADOS_MAX = 30;
const CONTINUAR_POR_HORA = 2;
const PEER_TEMPO = "30 seconds";

export type EstadoDoTrabalhador = "trabalhar" | "espera" | "erro" | "acabou" | "parado";

export interface TrabalhadorLido {
  /** null = this server. */
  readonly environmentId: EnvironmentId | null;
  readonly maquina: string | null;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly titulo: string;
  readonly status: OrchestratorMcpThreadStatus;
  readonly runId: string | null;
  readonly pedido: {
    readonly id: RuntimeRequestId;
    readonly tipo: "aprovacao" | "pergunta";
    /** What an approval asks for, read by `comOPedido`. */
    readonly texto?: string | undefined;
    /** `texto` does not say the whole request: there is no command to show. */
    readonly porLer?: boolean | undefined;
    readonly acao?: JocaActionKind | null | undefined;
  } | null;
  readonly classeDoErro: string | null;
  readonly paragemPedida: boolean;
  readonly atualizadoEm: number;
}

interface FioGuardado {
  readonly estado: EstadoDoTrabalhador;
  readonly titulo: string;
  readonly local: boolean;
  readonly avisado: string | null;
  readonly continuados: ReadonlyArray<string>;
  readonly continuacoes: ReadonlyArray<number>;
}

export interface Acabado {
  readonly titulo: string;
  readonly maquina: string | null;
  readonly em: string;
}

export interface EstadoDaVigia {
  readonly versao: 1;
  readonly fios: Readonly<Record<string, FioGuardado>>;
  readonly acabados: ReadonlyArray<Acabado>;
  readonly semLigacao: ReadonlyArray<string>;
}

export interface MudancaNaVigia {
  readonly tipo: Exclude<EstadoDoTrabalhador, "trabalhar">;
  readonly fio: TrabalhadorLido;
  /** A «continua» was sent for this error. */
  readonly repetido: boolean;
  readonly minutos: number;
}

export const lerEstadoDaVigia = (estado: unknown): EstadoDaVigia | null =>
  typeof estado === "object" &&
  estado !== null &&
  (estado as EstadoDaVigia).versao === 1 &&
  typeof (estado as EstadoDaVigia).fios === "object"
    ? {
        ...(estado as EstadoDaVigia),
        acabados: (estado as EstadoDaVigia).acabados ?? [],
        semLigacao: (estado as EstadoDaVigia).semLigacao ?? [],
      }
    : null;

const VIVOS: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

function classificar(
  fio: TrabalhadorLido,
  agora: number,
  paradoMs: number,
): EstadoDoTrabalhador | null {
  if (fio.pedido !== null) return "espera";
  if (VIVOS.has(fio.status)) {
    // JOCA: JOCA-V2 — a remote «waiting» with no pending request is not the owner's turn.
    return agora - fio.atualizadoEm >= paradoMs ? "parado" : "trabalhar";
  }
  if (fio.status === "failed") return "erro";
  if (fio.status === "interrupted") return fio.paragemPedida ? null : "erro";
  if (fio.status === "completed") return "acabou";
  return null;
}

const chaveDe = (fio: TrabalhadorLido) => `${fio.environmentId ?? "local"}:${fio.threadId}`;

function motivoParaContinuar(fio: TrabalhadorLido): AcaoDaVigia["motivo"] | null {
  if (fio.environmentId !== null || fio.pedido !== null || fio.runId === null) return null;
  if (fio.status === "failed" && fio.classeDoErro === "transport_error") return "falha-de-rede";
  if (fio.status === "interrupted" && !fio.paragemPedida) return "interrompido";
  return null;
}

export function compararTrabalhadores(
  anterior: unknown,
  lidos: ReadonlyArray<TrabalhadorLido>,
  agora: Date,
  paradoMinutos: number,
  // JOCA: JOCA-V2 — «continua» only when the owner turned it on (off by default).
  opcoes: { readonly autoNudge?: boolean } = {},
): {
  readonly estado: EstadoDaVigia;
  readonly mudancas: ReadonlyArray<MudancaNaVigia>;
  readonly acoes: ReadonlyArray<AcaoDaVigia>;
} {
  const prev = lerEstadoDaVigia(anterior);
  const agoraMs = agora.getTime();
  const fios: Record<string, FioGuardado> = {};
  const mudancas: MudancaNaVigia[] = [];
  const acoes: AcaoDaVigia[] = [];
  const novosAcabados: Acabado[] = [];
  const recentes = lidos.toSorted((a, b) => b.atualizadoEm - a.atualizadoEm).slice(0, FIOS_MAX);
  for (const fio of recentes) {
    const estado = classificar(fio, agoraMs, paradoMinutos * 60_000);
    if (estado === null) continue;
    const chave = chaveDe(fio);
    const antigo = prev?.fios[chave];
    let continuados = antigo?.continuados ?? [];
    const continuacoes = (antigo?.continuacoes ?? []).filter((t) => agoraMs - t < HORA_MS);
    const motivo = estado === "erro" && opcoes.autoNudge === true ? motivoParaContinuar(fio) : null;
    const continuar =
      motivo !== null &&
      !continuados.includes(fio.runId!) &&
      continuacoes.length < CONTINUAR_POR_HORA;
    if (continuar) {
      acoes.push({ tipo: "continuar", threadId: fio.threadId, projectId: fio.projectId, motivo });
      continuados = [...continuados, fio.runId!].slice(-10);
      continuacoes.push(agoraMs);
    }
    const marca = `${estado}:${fio.runId ?? ""}:${fio.pedido?.id ?? ""}`;
    const avisar =
      estado !== "trabalhar" &&
      marca !== antigo?.avisado &&
      !(prev === null && estado === "acabou");
    if (avisar) {
      mudancas.push({
        tipo: estado,
        fio,
        repetido: continuar,
        minutos: Math.floor((agoraMs - fio.atualizadoEm) / 60_000),
      });
      if (estado === "acabou") {
        novosAcabados.unshift({
          titulo: fio.titulo,
          maquina: fio.maquina,
          em: agora.toISOString(),
        });
      }
    }
    fios[chave] = {
      estado,
      titulo: fio.titulo,
      local: fio.environmentId === null,
      avisado: avisar ? marca : (antigo?.avisado ?? null),
      continuados,
      continuacoes,
    };
  }
  const acabados = [...novosAcabados, ...(prev?.acabados ?? [])]
    .filter((acabado) => agoraMs - Date.parse(acabado.em) < 24 * HORA_MS)
    .slice(0, ACABADOS_MAX);
  return {
    estado: { versao: 1, fios, acabados, semLigacao: prev?.semLigacao ?? [] },
    mudancas,
    acoes,
  };
}

const cortar = (texto: string, max: number) =>
  texto.length <= max ? texto : `${texto.slice(0, max - 1)}…`;
const naMaquina = (fio: TrabalhadorLido) => (fio.maquina === null ? "" : ` (${fio.maquina})`);

/** The notices for the owner, in pt-PT (the server writes them; Android shows them natively). */
export function avisosDaVigia(
  mudancas: ReadonlyArray<MudancaNaVigia>,
  rotina?: { readonly id: ScheduledTaskId; readonly nome: string },
): ReadonlyArray<AvisoNovo> {
  const source = {
    type: "workers" as const,
    ...(rotina === undefined ? {} : { routineId: rotina.id, routineName: rotina.nome }),
  };
  const alvo = (fio: TrabalhadorLido) => ({
    target: { environmentId: fio.environmentId, threadId: fio.threadId },
    projectId: fio.projectId,
  });
  const avisos: AvisoNovo[] = [];
  const acabados = mudancas.filter((m) => m.tipo === "acabou");
  if (acabados.length > 0) {
    avisos.push({
      kind: "done",
      urgent: false,
      source,
      title: cortar(`Acabou: ${acabados.map((m) => m.fio.titulo).join(", ")}`, 120),
      body: cortar(acabados.map((m) => `• ${m.fio.titulo}${naMaquina(m.fio)}`).join("\n"), 1200),
      ...(acabados.length === 1
        ? alvo(acabados[0]!.fio)
        : acabados.every((m) => m.fio.projectId === acabados[0]!.fio.projectId)
          ? { projectId: acabados[0]!.fio.projectId }
          : {}),
    });
  }
  for (const { tipo, fio, repetido, minutos } of mudancas) {
    if (tipo === "espera") {
      const pergunta = fio.pedido?.tipo !== "aprovacao";
      // An approval whose request cannot be read, or does not fit, is answered in the chat.
      const pedido = pergunta ? undefined : fio.pedido?.texto;
      const action =
        fio.environmentId !== null || fio.pedido === null
          ? {}
          : {
              action: {
                type: pergunta ? ("question" as const) : ("approval" as const),
                threadId: fio.threadId,
                requestId: fio.pedido.id,
              },
            };
      avisos.push({
        kind: "needsYou",
        urgent: true,
        source,
        title: cortar(`À espera de ti: ${fio.titulo}`, 120),
        body: `«${fio.titulo}»${naMaquina(fio)} está à espera de ${pergunta ? "uma resposta." : pedido === undefined ? "aprovação." : `aprovação:\n${pedido}`}`,
        ...alvo(fio),
        ...action,
        ...(pergunta ? {} : comConfirmacao(fio.pedido?.acao)),
        ...(pergunta || (pedido !== undefined && fio.pedido?.porLer !== true)
          ? {}
          : { incomplete: true }),
      });
    } else if (tipo === "erro" && fio.paragemPedida) {
      avisos.push({
        kind: "done",
        urgent: false,
        source,
        title: cortar(`Parado: ${fio.titulo}`, 120),
        body: cortar(`«${fio.titulo}»${naMaquina(fio)} foi parado a pedido.`, 1200),
        ...alvo(fio),
      });
    } else if (tipo === "erro") {
      avisos.push({
        kind: repetido ? "done" : "needsYou",
        urgent: false,
        source,
        title: cortar(`Erro em ${fio.titulo}`, 120),
        body: cortar(
          `«${fio.titulo}»${naMaquina(fio)} parou com um erro.${repetido ? " Repeti com «continua»." : ""}`,
          1200,
        ),
        ...alvo(fio),
      });
    } else if (tipo === "parado") {
      avisos.push({
        kind: "needsYou",
        urgent: false,
        source,
        title: cortar(`Parado há ${minutos} min: ${fio.titulo}`, 120),
        body: cortar(`«${fio.titulo}»${naMaquina(fio)} não avança há ${minutos} minutos.`, 1200),
        ...alvo(fio),
      });
    }
  }
  return avisos;
}

const PERGUNTAS: ReadonlySet<string> = new Set(["user_input", "mcp-elicitation"]);
const APROVACOES: ReadonlySet<string> = new Set([
  "command",
  "file-read",
  "file-change",
  "permission",
]);

/** Puts in each approval the request itself, which the thread shell does not carry. */
export const comOPedido = Effect.fn("comOPedido")(function* (
  mudancas: ReadonlyArray<MudancaNaVigia>,
) {
  const threads = yield* ThreadManagementService;
  return yield* Effect.forEach(mudancas, (mudanca) => {
    const { fio } = mudanca;
    const { pedido } = fio;
    if (mudanca.tipo !== "espera" || fio.environmentId !== null || pedido?.tipo !== "aprovacao") {
      return Effect.succeed(mudanca);
    }
    // Reading it is a bonus: whatever goes wrong, the notice still goes, and only opens the chat.
    return Effect.suspend(() =>
      threads.getThreadRecords(fio.threadId, ["turnItems"], {
        turnItemRequestIds: [pedido.id],
        turnItemTypes: ["approval_request"],
      }),
    ).pipe(
      Effect.map(({ turnItems }) => {
        const item = turnItems.find((turnItem) => turnItem.type === "approval_request");
        if (item?.type !== "approval_request") return mudanca;
        const texto = item.prompt ?? item.reason;
        const acao = classificarPedidoDoFornecedor({
          requestKind: item.requestKind,
          prompt: texto,
          appName: item.appName,
        });
        return {
          ...mudanca,
          fio: {
            ...fio,
            pedido: { ...pedido, texto, acao, ...(pedidoPorLer(item) ? { porLer: true } : {}) },
          },
        };
      }),
      Effect.orElseSucceed(() => mudanca),
      Effect.catchDefect(() => Effect.succeed(mudanca)),
    );
  });
});

// JOCA: JOCA-CHEFE — exportado para a varredura do chefe (JocaChefeMotor).
export function lidoDaShell(shell: OrchestrationV2ThreadShell): TrabalhadorLido {
  const pedido = shell.pendingRuntimeRequest;
  return {
    environmentId: null,
    maquina: null,
    threadId: shell.id,
    projectId: shell.projectId,
    titulo: shell.title,
    status: shell.status,
    runId: shell.latestRunId,
    pedido:
      pedido === null
        ? null
        : {
            id: pedido.id,
            tipo:
              APROVACOES.has(pedido.kind) && pedido.userOnly !== true && !PERGUNTAS.has(pedido.kind)
                ? "aprovacao"
                : "pergunta",
          },
    classeDoErro: shell.lastErrorClass ?? null,
    paragemPedida: shell.latestRunStopRequested === true,
    atualizadoEm: DateTime.toEpochMillis(shell.updatedAt),
  };
}

// JOCA: JOCA-CHEFE — exportado para a varredura do chefe (JocaChefeMotor).
export const lidoDoPeer = (
  link: { readonly environmentId: EnvironmentId; readonly label: string },
  item: OrchestratorMcpThreadListItem,
): TrabalhadorLido => ({
  environmentId: link.environmentId,
  maquina: link.label,
  threadId: item.threadId,
  projectId: item.projectId,
  titulo: item.title,
  status: item.status,
  runId: item.latestRunId,
  pedido: null,
  classeDoErro: null,
  paragemPedida: false,
  atualizadoEm: Date.parse(item.updatedAt),
});

// JOCA: BARRA-CHATS — a worker archived on its own leaves `t3_thread_list`; the chief reads it by id.
export const lidoDoDetalhe = (
  link: { readonly environmentId: EnvironmentId; readonly label: string },
  detalhe: OrchestratorMcpThreadDetail,
): TrabalhadorLido => ({
  environmentId: link.environmentId,
  maquina: link.label,
  threadId: detalhe.threadId,
  projectId: detalhe.projectId,
  titulo: detalhe.title,
  status: detalhe.status,
  runId: detalhe.latestRunId,
  pedido: null,
  classeDoErro: null,
  paragemPedida: false,
  atualizadoEm: Date.parse(detalhe.updatedAt),
});

const lerLocais = Effect.fn("lerLocais")(function* (
  jocaProjectId: ProjectId,
  anteriores: ReadonlyArray<ThreadId>,
) {
  const threads = yield* ThreadManagementService;
  const indice = yield* threads.listActiveShellIndex();
  const ids = new Set<ThreadId>(anteriores);
  for (const entrada of indice) {
    if (
      entrada.mayBeLive &&
      entrada.projectId !== jocaProjectId &&
      isListedThreadLineage(entrada.lineage)
    ) {
      ids.add(entrada.id);
    }
  }
  const shells = yield* Effect.forEach(
    [...ids],
    (id) => threads.getThreadShell(id).pipe(Effect.orElseSucceed(() => null)),
    { concurrency: 4 },
  );
  return shells
    .filter(
      (shell): shell is OrchestrationV2ThreadShell =>
        shell !== null &&
        shell.projectId !== jocaProjectId &&
        shell.archivedAt === null &&
        shell.deletedAt === null &&
        isListedThreadLineage(shell.lineage) &&
        // JocaBotsMotor follows the bots.
        !eChatDoBot(shell),
    )
    .map(lidoDaShell);
});

const lerRemotos = Effect.gen(function* () {
  const links = yield* Effect.serviceOption(PeerLinks.PeerLinks);
  const cliente = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
  if (Option.isNone(links) || Option.isNone(cliente) || links.value.disabled !== undefined) {
    return { lidos: [] as ReadonlyArray<TrabalhadorLido>, semLigacao: [] as ReadonlyArray<string> };
  }
  const lista = yield* links.value.list.pipe(Effect.orElseSucceed(() => []));
  const respostas = yield* Effect.forEach(
    lista.filter((link) => link.status === "reachable"),
    (link) =>
      cliente.value
        .call({
          environmentId: link.environmentId,
          tool: "t3_thread_list",
          arguments: { allProjects: true, settled: false, limit: 100 },
          limits: { runtimeMode: "approval-required", interactionMode: "default" },
          success: OrchestratorMcpThreadListResult,
        })
        .pipe(
          Effect.timeout(PEER_TEMPO),
          Effect.map((resultado) => ({
            lidos: resultado.threads
              .filter((item) => item.relationshipToParent !== "subagent")
              .map((item) => lidoDoPeer(link, item)),
            semLigacao: null,
          })),
          Effect.catchCause(() => Effect.succeed({ lidos: [], semLigacao: link.label })),
        ),
    { concurrency: 4 },
  );
  return {
    lidos: respostas.flatMap((r) => r.lidos),
    semLigacao: respostas.flatMap((r) => (r.semLigacao === null ? [] : [r.semLigacao])),
  };
});

// JOCA: JOCA-CHEFE — os trabalhadores do JOCA têm o resumo do chefe; a vigia deixa-os.
export const semTrabalhadoresDoJoca = (
  lidos: ReadonlyArray<TrabalhadorLido>,
  chaves: ReadonlySet<string>,
): ReadonlyArray<TrabalhadorLido> =>
  chaves.size === 0 ? lidos : lidos.filter((fio) => !chaves.has(chaveDe(fio)));

const chavesDoChefe = Effect.serviceOption(JocaChefe).pipe(
  Effect.flatMap((chefe) =>
    Option.isSome(chefe) ? chefe.value.chaves : Effect.succeed(new Set<string>()),
  ),
);

// JOCA: PROATIVIDADE — «continua» only when the owner turned on autoNudgeStalled.
const autoNudgeLigado = Effect.serviceOption(ServerSettings.ServerSettingsService).pipe(
  Effect.flatMap((settings) =>
    Option.isNone(settings)
      ? Effect.succeed(false)
      : settings.value.getSettings.pipe(
          Effect.map((s) => s.jocaProactivity.autoNudgeStalled),
          Effect.orElseSucceed(() => false),
        ),
  ),
);

type CheckTrabalhadores = Extract<JocaRoutineCheck, { kind: "workers" }>;

export const verificarTrabalhadores = Effect.fn("verificarTrabalhadores")(function* (
  check: CheckTrabalhadores,
  estado: unknown,
  ctx: ContextoDaVerificacao,
) {
  const anterior = lerEstadoDaVigia(estado);
  const anteriores = Object.entries(anterior?.fios ?? {})
    .filter(([, fio]) => fio.local)
    .map(([chave]) => chave.slice("local:".length) as ThreadId);
  const locais = yield* lerLocais(ctx.jocaProjectId, anteriores).pipe(
    Effect.mapError(
      (cause) => new ErroDaVerificacao({ detalhe: "não foi possível ler os trabalhadores", cause }),
    ),
  );
  const remotos = yield* lerRemotos;
  const chaves = yield* chavesDoChefe;
  const comparado = compararTrabalhadores(
    estado,
    semTrabalhadoresDoJoca([...locais, ...remotos.lidos], chaves),
    ctx.agora,
    check.stalledMinutes,
    { autoNudge: yield* autoNudgeLigado },
  );
  const rotina = { id: ctx.rotina.id, nome: ctx.rotina.nome };
  const novasFalhas = remotos.semLigacao.filter(
    (label) => !(anterior?.semLigacao ?? []).includes(label),
  );
  const avisos: ReadonlyArray<AvisoNovo> = [
    ...avisosDaVigia(yield* comOPedido(comparado.mudancas), rotina),
    ...novasFalhas.map((label): AvisoNovo => ({
      kind: "done",
      urgent: false,
      source: { type: "workers", routineId: rotina.id, routineName: rotina.nome },
      title: cortar(`Sem ligação a ${label}`, 120),
      body: cortar(`A vigia não conseguiu ler os trabalhadores em ${label}.`, 1200),
    })),
  ];
  return {
    fire: avisos.length > 0 || comparado.acoes.length > 0,
    state: { ...comparado.estado, semLigacao: remotos.semLigacao },
    avisos,
    acoes: comparado.acoes,
  } satisfies ResultadoDaVerificacao;
});
