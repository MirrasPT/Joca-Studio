// JOCA: MOVEL-JOCA — onde vive o JOCA (a máquina do cofre) e qual é o chat dele; igual na web e no telemóvel.
// A casa lê-se de `joca.vaultStatus` (`host` da máquina do cofre, onda 3); nada se guarda aqui.
import {
  isListedThreadLineage,
  type EnvironmentId,
  type JocaVaultStatus,
} from "@t3tools/contracts";

import { findProjectByPath } from "./projects.ts";
import type { EnvironmentThreadShell } from "./shell.ts";

export interface JocaHost {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

/** Um ambiente com `jocaWorkspaceRoot`. host: null = é a máquina do cofre; JocaHost = aponta para outra; undefined = ainda não se sabe (sem resposta ou servidor antigo: vale como null). */
export interface JocaCandidato {
  readonly environmentId: EnvironmentId;
  readonly host: JocaHost | null | undefined;
  // JOCA: JOCA-CHEFE
  /** true = this server has `maquina.json` (the owner chose); undefined = unknown. */
  readonly escolhida?: boolean | undefined;
  /** true = JOCA's project already exists there (the client sees it in that machine's projects). */
  readonly temJoca?: boolean | undefined;
}

// JOCA: JOCA-CASA — a casa escolhida à parte do cofre; servidor antigo sem `home` → a máquina do cofre.
export function casaDoEstado(status: JocaVaultStatus): {
  readonly host: JocaHost | null;
  readonly escolhida: boolean | undefined;
} {
  return status.home === undefined
    ? { host: status.host, escolhida: status.chosen }
    : { host: status.home.host, escolhida: status.home.chosen };
}

export type CasaDoJoca =
  | { readonly tipo: "uma"; readonly environmentId: EnvironmentId }
  | {
      readonly tipo: "varias";
      readonly environmentId: EnvironmentId;
      readonly outras: ReadonlyArray<EnvironmentId>;
    }
  | { readonly tipo: "fora"; readonly host: JocaHost }
  | { readonly tipo: "nenhuma" };

export function casaDoJoca(input: {
  /** Pela ordem estável de quem chama (o telemóvel ordena pelo nome da máquina, depois pelo id). */
  readonly candidatos: ReadonlyArray<JocaCandidato>;
  /** Web: o computador local. Omisso no telemóvel. */
  readonly preferir?: {
    readonly environmentId: EnvironmentId;
    readonly host: JocaHost | null | undefined;
    // JOCA: JOCA-CHEFE
    readonly escolhida?: boolean | undefined;
  } | null;
}): CasaDoJoca {
  const { candidatos, preferir } = input;
  const eCandidato = (environmentId: EnvironmentId) =>
    candidatos.some((candidato) => candidato.environmentId === environmentId);

  if (preferir) {
    if (!preferir.host) {
      // JOCA: JOCA-CHEFE — sem casa escolhida, um computador não cria um JOCA se outro ligado já o tem.
      const semEscolha = semEscolhaNoLocal(candidatos, preferir);
      if (semEscolha) return semEscolha;
      return eCandidato(preferir.environmentId)
        ? { tipo: "uma", environmentId: preferir.environmentId }
        : { tipo: "nenhuma" };
    }
    return eCandidato(preferir.host.environmentId)
      ? { tipo: "uma", environmentId: preferir.host.environmentId }
      : { tipo: "fora", host: preferir.host };
  }

  // Map guarda a ordem da primeira vez que cada máquina é apontada (desempate de `fora`).
  const apontados = new Map<EnvironmentId, { host: JocaHost; votos: number }>();
  for (const { environmentId, host, escolhida } of candidatos) {
    // JOCA: JOCA-CHEFE — a máquina escolhida como casa vota em si própria.
    if (host === null && escolhida === true) votar(apontados, { environmentId, label: "" });
    if (!host) continue;
    votar(apontados, host);
  }

  const livres = candidatos.filter((candidato) => !candidato.host);
  let casa: { environmentId: EnvironmentId; votos: number } | null = null;
  for (const { environmentId } of livres) {
    const votos = apontados.get(environmentId)?.votos ?? 0;
    if (votos > (casa?.votos ?? 0)) casa = { environmentId, votos };
  }
  if (casa) return { tipo: "uma", environmentId: casa.environmentId };

  let maisApontado: { host: JocaHost; votos: number } | null = null;
  for (const apontado of apontados.values()) {
    if (apontado.votos > (maisApontado?.votos ?? 0)) maisApontado = apontado;
  }
  if (maisApontado) return { tipo: "fora", host: maisApontado.host };

  // JOCA: JOCA-CHEFE — entre livres sem votos, os que já têm o JOCA passam à frente.
  const comJoca = livres.filter((candidato) => candidato.temJoca === true);
  // JOCA: JOCA-CHEFE
  const porEscolher = comJoca.length > 0 ? comJoca : livres;
  // JOCA: JOCA-CHEFE
  const [primeiro, segundo] = porEscolher;
  if (!primeiro) return { tipo: "nenhuma" };
  if (!segundo) return { tipo: "uma", environmentId: primeiro.environmentId };
  // JOCA: JOCA-CHEFE
  const escolhido = porEscolher.find((candidato) => candidato.host === null) ?? primeiro;
  return {
    tipo: "varias",
    environmentId: escolhido.environmentId,
    // JOCA: JOCA-CHEFE
    outras: porEscolher
      .filter((candidato) => candidato !== escolhido)
      .map((candidato) => candidato.environmentId),
  };
}

// JOCA: JOCA-CHEFE
function votar(
  apontados: Map<EnvironmentId, { host: JocaHost; votos: number }>,
  host: JocaHost,
): void {
  const atual = apontados.get(host.environmentId);
  if (atual) atual.votos += 1;
  else apontados.set(host.environmentId, { host, votos: 1 });
}

// JOCA: JOCA-CHEFE — o local não aponta para outra máquina e não foi escolhido: se outro computador ligado
// já tem o JOCA, usa esse (o local sem JOCA) ou abre o seu e pede para escolher (os dois com JOCA).
function semEscolhaNoLocal(
  candidatos: ReadonlyArray<JocaCandidato>,
  preferir: { readonly environmentId: EnvironmentId; readonly escolhida?: boolean | undefined },
): CasaDoJoca | null {
  if (preferir.escolhida === true) return null;
  const outros = candidatos
    .filter((candidato) => candidato.environmentId !== preferir.environmentId)
    .filter((candidato) => candidato.temJoca === true)
    .map((candidato) => candidato.environmentId);
  const [primeiro, ...resto] = outros;
  if (primeiro === undefined) return null;
  const localTemJoca = candidatos.some(
    (candidato) => candidato.environmentId === preferir.environmentId && candidato.temJoca === true,
  );
  if (localTemJoca)
    return { tipo: "varias", environmentId: preferir.environmentId, outras: outros };
  return resto.length === 0
    ? { tipo: "uma", environmentId: primeiro }
    : { tipo: "varias", environmentId: primeiro, outras: resto };
}

/** O ambiente a usar: o de `uma` e o primeiro de `varias`; `fora`/`nenhuma` → null. */
export function ambienteDaCasa(casa: CasaDoJoca): EnvironmentId | null {
  return casa.tipo === "uma" || casa.tipo === "varias" ? casa.environmentId : null;
}

// Movidas sem mudanças de `apps/web/src/joca/assistente/chat.ts` (ASSIST).
interface ProjetoComPasta {
  readonly environmentId: string;
  readonly id: string;
  readonly workspaceRoot: string;
}

type ChatCandidato = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "projectId" | "createdAt" | "archivedAt" | "deletedAt" | "lineage"
> & {
  /** The stored state, as the server picks the same chat; the row itself never says settled. */
  readonly source: Pick<EnvironmentThreadShell["source"], "settledOverride">;
};

/** O projeto do ambiente cuja pasta é a do JOCA; sem ambiente ou sem pasta não há JOCA. */
export function projetoDoJoca<T extends ProjetoComPasta>(
  projects: ReadonlyArray<T>,
  environmentId: string | null,
  root: string | null | undefined,
): T | null {
  if (environmentId === null || !root) return null;
  return (
    findProjectByPath(
      projects.filter((project) => project.environmentId === environmentId),
      root,
    ) ?? null
  );
}

/** Without a JOCA the server answers with the project of the loose chats: none of those is its own. */
export const respondeuOJoca = (
  root: string | null | undefined,
  resposta: { readonly workspaceRoot: string },
): boolean => !root || resposta.workspaceRoot === root;

/** O chat de topo mais antigo que ainda está aberto; reabrir um mais antigo devolve-o. */
export function escolherChatDoJoca<T extends ChatCandidato>(
  threads: ReadonlyArray<T>,
  projeto: { readonly environmentId: string; readonly id: string } | null,
): T | null {
  if (projeto === null) return null;
  let escolhido: T | null = null;
  for (const thread of threads) {
    if (
      thread.environmentId !== projeto.environmentId ||
      thread.projectId !== projeto.id ||
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.source.settledOverride === "settled" ||
      !isListedThreadLineage(thread.lineage)
    ) {
      continue;
    }
    const ordem =
      escolhido === null
        ? -1
        : Date.parse(thread.createdAt) - Date.parse(escolhido.createdAt) ||
          thread.id.localeCompare(escolhido.id);
    if (ordem < 0) escolhido = thread;
  }
  return escolhido;
}

/** What a machine says about its assistants' folders: its whole config, or JOCA's folder alone. */
type PastasDosAssistentes =
  | string
  | {
      readonly jocaWorkspaceRoot?: string | undefined;
      readonly jocaAssistantProjectIds?: ReadonlyArray<string> | undefined;
    }
  | null
  | undefined;

// JOCA: JOCA-CHEFE — o projeto do JOCA de cada ambiente com `jocaWorkspaceRoot` (de todos, não só o da casa).
export function projetosDoJoca<T extends ProjetoComPasta>(
  projects: ReadonlyArray<T>,
  rootPorAmbiente: (environmentId: string) => PastasDosAssistentes,
): ReadonlyArray<T> {
  return projects.filter((project) => eProjetoDoJoca(project, rootPorAmbiente));
}

// JOCA: JOCA-CHEFE — os projetos sem esses (o mesmo array quando nenhum sai).
export function semProjetosDoJoca<T extends ProjetoComPasta>(
  projects: ReadonlyArray<T>,
  rootPorAmbiente: (environmentId: string) => PastasDosAssistentes,
): ReadonlyArray<T> {
  const resto = projects.filter((project) => !eProjetoDoJoca(project, rootPorAmbiente));
  return resto.length === projects.length ? projects : resto;
}

// JOCA: JOCA-CHEFE
function eProjetoDoJoca(
  project: ProjetoComPasta,
  rootPorAmbiente: (environmentId: string) => PastasDosAssistentes,
): boolean {
  const pastas = rootPorAmbiente(project.environmentId);
  const root = typeof pastas === "string" ? pastas : pastas?.jocaWorkspaceRoot;
  return (
    (!!root && findProjectByPath([project], root) !== undefined) ||
    (typeof pastas === "object" && pastas?.jocaAssistantProjectIds?.includes(project.id) === true)
  );
}
