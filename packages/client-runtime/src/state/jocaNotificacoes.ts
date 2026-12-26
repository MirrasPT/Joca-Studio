// Joca Studio — NOTIFICACOES: a central de notificações (sino), igual no computador e no telemóvel.
// Junta os avisos do JOCA (com histórico no servidor da casa) às entradas derivadas do estado dos fios
// que o cliente já tem: «Acabou», «À espera de ti», «Erro». Sem armazém novo: o histórico dos fios é o
// último acontecimento de cada um, e «por ler» segue a marca de visita (`lastVisitedAt`) do servidor.
import type {
  EnvironmentId,
  JocaNotice,
  JocaNoticesSnapshot,
  ServerConfig,
} from "@t3tools/contracts";
import { idDaNotificacao, pedidoDoAviso } from "@t3tools/shared/jocaAvisos";
import { AsyncResult, Atom } from "effect/reactivity";

import type { EnvironmentThreadShell } from "./models.ts";

/** O que aconteceu, para o ícone e o rótulo. `precisaDeTi` e `aviso` são do JOCA; o resto, dos fios. */
export type TipoDeNotificacao =
  | "aviso"
  | "precisaDeTi"
  | "aprovacao"
  | "pergunta"
  | "pedido"
  | "erro"
  | "limite"
  | "acabou";

export type FioParaNotificar = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "projectId"
  | "title"
  | "archivedAt"
  | "deletedAt"
  | "updatedAt"
  | "lastVisitedAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingUserInputAt"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "latestRun"
  | "runtime"
>;

export type EntradaDeNotificacao =
  | {
      readonly chave: string;
      readonly origem: "joca";
      readonly tipo: "aviso" | "precisaDeTi";
      readonly titulo: string;
      readonly quando: string;
      readonly porLer: boolean;
      readonly aviso: JocaNotice;
    }
  | {
      readonly chave: string;
      readonly origem: "chat";
      readonly tipo: Exclude<TipoDeNotificacao, "aviso" | "precisaDeTi">;
      readonly titulo: string;
      readonly quando: string;
      readonly porLer: boolean;
      readonly fio: FioParaNotificar;
    };

const A_TRABALHAR = new Set(["preparing", "queued", "starting", "running", "waiting"]);
/** Os fios com trabalho a correr ou à espera de vez: o que «Travar tudo» interrompe. */
export function fiosATrabalhar<Fio extends Pick<EnvironmentThreadShell, "runtime">>(
  fios: ReadonlyArray<Fio>,
): ReadonlyArray<Fio> {
  return fios.filter((fio) => fio.runtime !== null && A_TRABALHAR.has(fio.runtime.status));
}

/** Lidas mais antigas do que isto saem da lista; por ler ficam sempre. */
const JANELA_MS = 7 * 24 * 60 * 60 * 1000;
const MAXIMO = 200;

const ms = (iso: string | null | undefined): number => Date.parse(iso ?? "");

/** Visto depois de `quando`? Sem visita = por ler (como `hasUnseenRunFailure`). */
function naoVisto(quando: string, lastVisitedAt: string | null | undefined): boolean {
  const visto = ms(lastVisitedAt);
  const em = ms(quando);
  if (Number.isNaN(visto) || Number.isNaN(em)) return true;
  return em > visto;
}

/** O último acontecimento do fio que interessa ao dono, ou `null` (a trabalhar, parado, sem corrida). */
export function estadoDoFio(
  fio: FioParaNotificar,
): { readonly tipo: TipoDeNotificacao; readonly quando: string; readonly porLer: boolean } | null {
  // À espera de ti: por ler até o dono abrir o fio ou marcar como lido; o pedido continua no fio.
  if (fio.hasPendingApprovals || fio.pendingSubagentRequest === "approval") {
    const quando = fio.pendingUserInputAt ?? fio.updatedAt;
    return { tipo: "aprovacao", quando, porLer: naoVisto(quando, fio.lastVisitedAt) };
  }
  if (fio.hasPendingUserInput || fio.pendingSubagentRequest === "user_input") {
    const quando = fio.pendingUserInputAt ?? fio.updatedAt;
    return { tipo: "pergunta", quando, porLer: naoVisto(quando, fio.lastVisitedAt) };
  }
  if ((fio.pendingGuestMessageCount ?? 0) > 0) {
    return {
      tipo: "pedido",
      quando: fio.updatedAt,
      porLer: naoVisto(fio.updatedAt, fio.lastVisitedAt),
    };
  }
  if (fio.runtime !== null && A_TRABALHAR.has(fio.runtime.status)) return null;
  const run = fio.latestRun;
  if (fio.runtime?.status === "failed" || run?.status === "failed") {
    const quando = run?.completedAt ?? run?.startedAt ?? run?.requestedAt ?? fio.updatedAt;
    const tipo = fio.runtime?.lastErrorClass === "usage_limit" ? "limite" : "erro";
    return { tipo, quando, porLer: naoVisto(quando, fio.lastVisitedAt) };
  }
  if (run?.status === "completed" && run.completedAt) {
    // Como `hasUnseenCompletion` na barra: um fio nunca visitado não conta como «Acabou» por ver.
    const porLer = fio.lastVisitedAt ? naoVisto(run.completedAt, fio.lastVisitedAt) : false;
    return { tipo: "acabou", quando: run.completedAt, porLer };
  }
  return null;
}

const ESPERA = new Set<TipoDeNotificacao>(["aprovacao", "pergunta", "pedido"]);

/**
 * Os fios que um aviso do JOCA já cobre (o aviso tem os botões; a entrada do fio repetia-o): qualquer aviso
 * aberto e, mesmo lido, o «precisa de ti» sobre o mesmo pedido (feito depois de ele começar).
 */
function cobertura(avisos: ReadonlyArray<JocaNotice>) {
  const abertos = new Set<string>();
  const pedidoEm = new Map<string, number>();
  for (const aviso of avisos) {
    const fios = [
      aviso.target?.threadId,
      aviso.action && "threadId" in aviso.action ? aviso.action.threadId : undefined,
    ];
    for (const fio of fios) {
      if (fio === undefined) continue;
      if (aviso.status === "open") abertos.add(fio);
      if (aviso.kind === "needsYou")
        pedidoEm.set(fio, Math.max(pedidoEm.get(fio) ?? 0, ms(aviso.createdAt)));
    }
  }
  return (fio: string, estado: { readonly tipo: TipoDeNotificacao; readonly quando: string }) =>
    abertos.has(fio) || (ESPERA.has(estado.tipo) && (pedidoEm.get(fio) ?? -1) >= ms(estado.quando));
}

/** Tudo numa lista, do mais recente para o mais antigo. */
export function juntarNotificacoes(input: {
  readonly avisos: ReadonlyArray<JocaNotice>;
  readonly fios: ReadonlyArray<FioParaNotificar>;
  readonly agora: number;
}): ReadonlyArray<EntradaDeNotificacao> {
  // A chat is listed by its own entry: its notice is there to call, not to say it twice.
  const avisos = input.avisos.filter((aviso) => aviso.source.chat !== true);
  const coberto = cobertura(avisos);
  const entradas: Array<EntradaDeNotificacao> = avisos.map((aviso) => ({
    chave: `aviso:${idDaNotificacao(maquinaDoAviso(aviso), aviso.id)}`,
    origem: "joca",
    // Once answered, or out of time, it needs nobody.
    tipo: aviso.kind === "needsYou" && aviso.status === "open" ? "precisaDeTi" : "aviso",
    titulo: aviso.title,
    quando: aviso.createdAt,
    porLer: aviso.status === "open",
    aviso,
  }));
  for (const fio of input.fios) {
    if (fio.archivedAt !== null || fio.deletedAt !== null) continue;
    const estado = estadoDoFio(fio);
    if (estado === null || estado.tipo === "aviso" || estado.tipo === "precisaDeTi") continue;
    if (coberto(fio.id, estado)) continue;
    entradas.push({
      chave: `fio:${fio.environmentId}:${fio.id}`,
      origem: "chat",
      tipo: estado.tipo,
      titulo: fio.title,
      quando: estado.quando,
      porLer: estado.porLer,
      fio,
    });
  }
  const desde = input.agora - JANELA_MS;
  return entradas
    .filter((entrada) => entrada.porLer || ms(entrada.quando) >= desde)
    .sort((a, b) => (ms(b.quando) || 0) - (ms(a.quando) || 0))
    .slice(0, MAXIMO);
}

export function contarPorLer(entradas: ReadonlyArray<EntradaDeNotificacao>): number {
  return entradas.filter((entrada) => entrada.porLer).length;
}

/** O dia local de uma data ISO, `AAAA-MM-DD`; vazio se a data não se lê. */
export function diaLocal(iso: string): string {
  // oxlint-disable-next-line effecttsgo/global-date -- the device's local calendar day, outside any Effect.
  const data = new Date(ms(iso));
  if (Number.isNaN(data.getTime())) return "";
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${data.getFullYear()}-${dois(data.getMonth() + 1)}-${dois(data.getDate())}`;
}

/** Por dia local, pela ordem que já trazem. */
export function agruparPorDia(
  entradas: ReadonlyArray<EntradaDeNotificacao>,
): ReadonlyArray<{ readonly dia: string; readonly entradas: ReadonlyArray<EntradaDeNotificacao> }> {
  const grupos: Array<{ dia: string; entradas: Array<EntradaDeNotificacao> }> = [];
  for (const entrada of entradas) {
    const dia = diaLocal(entrada.quando);
    const ultimo = grupos.at(-1);
    if (ultimo?.dia === dia) ultimo.entradas.push(entrada);
    else grupos.push({ dia, entradas: [entrada] });
  }
  return grupos;
}

/** The rule requests this chat waits on, oldest first: the notices of its own machine. */
export const pedidosDeRegraDoChat = (
  avisos: ReadonlyArray<JocaNotice>,
  threadId: string,
  agora: number,
): ReadonlyArray<JocaNotice> =>
  avisos
    .filter(
      (aviso) =>
        aviso.status === "open" &&
        aviso.action?.type === "rule" &&
        aviso.action.threadId === threadId &&
        !(ms(aviso.expiresAt) <= agora),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

/** Avisos que se decidem no cartão (proposta, regra, pagamento, aprovador, corrida longa): «lido» não os fecha. */
export function avisoSoComDecisao(aviso: JocaNotice): boolean {
  switch (aviso.action?.type) {
    case "proposal":
    case "rule":
    case "payment":
    case "approver":
    case "permission":
    case "missed":
    case "vaultWait":
    case "longRun":
      return true;
    default:
      return false;
  }
}

/** The chat where a request answered there lives; null for one that is answered on the notice. */
export const fioDoPedido = ({ action }: Pick<JocaNotice, "action">) =>
  action?.type === "approval" || action?.type === "question" ? action.threadId : null;

/**
 * Whether it is known that a request no longer waits: read is not answered. Reading marks a request
 * of a chat as seen, so only the chat (`fio`) can tell; one decided on its card only closes for real.
 */
export const pedidoJaNaoEspera = (
  aviso: JocaNotice,
  fio: Pick<EnvironmentThreadShell, "hasPendingApprovals" | "hasPendingUserInput"> | null,
): boolean =>
  aviso.kind === "needsYou" &&
  aviso.status === "seen" &&
  (avisoSoComDecisao(aviso) ||
    (fioDoPedido(aviso) !== null &&
      fio !== null &&
      !fio.hasPendingApprovals &&
      !fio.hasPendingUserInput));

/**
 * O que «Marcar tudo como lido» marca: todos os avisos abertos (até 100, o limite do RPC) menos os que
 * esperam uma decisão (`avisoSoComDecisao`), e todos os fios por ler. Um pedido à espera continua no fio.
 */
export function paraMarcarComoLidas(entradas: ReadonlyArray<EntradaDeNotificacao>): {
  readonly avisos: ReadonlyArray<JocaNotice>;
  readonly fios: ReadonlyArray<FioParaNotificar>;
} {
  const avisos: Array<JocaNotice> = [];
  const fios: Array<FioParaNotificar> = [];
  for (const entrada of entradas) {
    if (!entrada.porLer) continue;
    if (entrada.origem === "chat") fios.push(entrada.fio);
    else if (!avisoSoComDecisao(entrada.aviso)) avisos.push(entrada.aviso);
  }
  return { avisos: avisos.slice(0, 100), fios };
}

/** A notice and the machine it lives on: the answer goes back there. */
export type AvisoDaMaquina = JocaNotice & { readonly maquina: EnvironmentId };

export interface AvisosDasMaquinas extends JocaNoticesSnapshot {
  readonly notices: ReadonlyArray<AvisoDaMaquina>;
  /** Every machine's copy, the ones the list folds too: what was answered on each. */
  readonly todos: ReadonlyArray<AvisoDaMaquina>;
}

/** The machine of a notice from the list of every machine. */
export const maquinaDoAviso = (aviso: JocaNotice): EnvironmentId | undefined =>
  (aviso as Partial<AvisoDaMaquina>).maquina;

/** The machine an entry of the list comes from. */
export const maquinaDaEntrada = (entrada: EntradaDeNotificacao): EnvironmentId | undefined =>
  entrada.origem === "chat" ? entrada.fio.environmentId : maquinaDoAviso(entrada.aviso);

const chama = (aviso: JocaNotice) => aviso.status === "open" && !aviso.quiet;

/**
 * One notice in two machines, as a restored copy leaves it: the old one calls, the copy stays quiet.
 * Two that both call are two, each answered on its own machine.
 */
const eCopia = (a: JocaNotice, b: JocaNotice) =>
  a.createdAt === b.createdAt && pedidoDoAviso(a) === pedidoDoAviso(b) && !(chama(a) && chama(b));

/** Which copy shows: the one that calls, else the one still open. */
const peso = (aviso: JocaNotice) => (chama(aviso) ? 2 : aviso.status === "open" ? 1 : 0);

/** Every machine's notices in one list, newest first; a copy shows once. */
function juntarAvisosDasMaquinas(
  maquinas: ReadonlyArray<readonly [EnvironmentId, JocaNoticesSnapshot]>,
): AvisosDasMaquinas {
  const porId = new Map<string, Array<AvisoDaMaquina>>();
  const todos: Array<AvisoDaMaquina> = [];
  let openCount = 0;
  for (const [maquina, snapshot] of maquinas) {
    openCount += snapshot.openCount;
    for (const aviso of snapshot.notices) {
      const daqui: AvisoDaMaquina = {
        ...aviso,
        maquina,
        ...(aviso.target === undefined
          ? {}
          : {
              target: {
                ...aviso.target,
                environmentId: aviso.target.environmentId ?? maquina,
              },
            }),
      };
      todos.push(daqui);
      const mesmos = porId.get(daqui.id) ?? [];
      porId.set(daqui.id, mesmos);
      const i = mesmos.findIndex((outro) => eCopia(outro, daqui));
      const outro = mesmos[i];
      if (outro === undefined) {
        mesmos.push(daqui);
        continue;
      }
      // Of two open ones only one is listed, so only one is counted.
      if (outro.status === "open" && daqui.status === "open") openCount -= 1;
      if (peso(daqui) > peso(outro)) mesmos[i] = daqui;
    }
  }
  return {
    openCount,
    todos,
    notices: [...porId.values()]
      .flat()
      .sort((a, b) => (ms(b.createdAt) || 0) - (ms(a.createdAt) || 0)),
  };
}

/** The ids each machine holds; `undefined` for a notice that names none. */
export function avisosPorMaquina(
  avisos: ReadonlyArray<{ readonly id: string; readonly maquina?: string | undefined }>,
): ReadonlyMap<EnvironmentId | undefined, ReadonlyArray<string>> {
  const grupos = new Map<EnvironmentId | undefined, Array<string>>();
  for (const aviso of avisos) {
    const maquina = aviso.maquina as EnvironmentId | undefined;
    grupos.set(maquina, [...(grupos.get(maquina) ?? []), aviso.id]);
  }
  return grupos;
}

type Marcado = { readonly _tag: "Success" } | { readonly _tag: "Failure"; readonly error: string };

/** Marks each notice on its own machine; a failure names the ones that stayed (`idDaNotificacao`). */
export async function marcarNasMaquinas(
  avisos: ReadonlyArray<{ readonly id: string; readonly maquina?: string | undefined }>,
  marcar: (maquina: EnvironmentId | undefined, ids: ReadonlyArray<string>) => Promise<Marcado>,
): Promise<
  | { readonly _tag: "Success" }
  | { readonly _tag: "Failure"; readonly error: string; readonly falhados: ReadonlyArray<string> }
> {
  const respostas = await Promise.all(
    [...avisosPorMaquina(avisos)].map(async ([maquina, ids]) => ({
      maquina,
      ids,
      resultado: await marcar(maquina, ids),
    })),
  );
  let error: string | null = null;
  const falhados: Array<string> = [];
  for (const { maquina, ids, resultado } of respostas) {
    if (resultado._tag === "Success") continue;
    error ??= resultado.error;
    falhados.push(...ids.map((id) => idDaNotificacao(maquina, id)));
  }
  return error === null ? { _tag: "Success" } : { _tag: "Failure", error, falhados };
}

/** The live list of every connected machine; `null` while none has answered. */
export function criarAvisosDasMaquinas<E>(atoms: {
  readonly configs: Atom.Atom<ReadonlyMap<EnvironmentId, Pick<ServerConfig, "jocaWorkspaceRoot">>>;
  /** The home machine: its copy of a notice is read first. */
  readonly casa: Atom.Atom<EnvironmentId | null>;
  readonly avisos: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<JocaNoticesSnapshot, E>>;
}): Atom.Atom<AvisosDasMaquinas | null> {
  return Atom.make((get) => {
    const casa = get(atoms.casa);
    const respostas = [...get(atoms.configs)]
      .filter(([, config]) => config.jocaWorkspaceRoot)
      .sort(([a], [b]) => Number(b === casa) - Number(a === casa))
      .flatMap(([environmentId]) => {
        const resposta = get(atoms.avisos(environmentId));
        return AsyncResult.isSuccess(resposta) ? [[environmentId, resposta.value] as const] : [];
      });
    return respostas.length === 0 ? null : juntarAvisosDasMaquinas(respostas);
  }).pipe(Atom.withLabel("joca:avisos:maquinas"));
}
