// Joca Studio — o que o guia deixou ligado e o que falta, com o passo que o resolve.
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";

import { aChegar } from "../assistentes/AvisoDaMaquina";
import type { AssistenteNaLista, ListaDosAssistentes } from "../assistentes/lista";
import type { Passo } from "./passos";

export type Item =
  | "inteligencia"
  | "github"
  | "google"
  | "ferramentas"
  | "cofre"
  | "projetos"
  | "assistente";

/** Null while it is still being read, or when it cannot be read: it is never called missing. */
export interface Leituras {
  readonly agentes: number | null;
  readonly github: string | null | undefined;
  readonly google: ReadonlyArray<string> | null;
  readonly ferramentas: ReadonlyArray<{ readonly enabled: boolean }> | null;
  readonly cofre: JocaVaultStatus | null;
  /** The person's own: never the assistants' folders. */
  readonly projetos: ReadonlyArray<ProjetoDaPessoa> | null;
  readonly assistentes: ListaDosAssistentes;
  /** The computer being set up: its list has to arrive before an assistant can be missing. */
  readonly aqui: EnvironmentId;
}

export interface Linha {
  readonly item: Item;
  readonly passo: Passo;
  /** `sem-ligacao`: it lives on another machine that can't be reached, so nobody can say. */
  readonly estado: "ligado" | "falta" | "a-ler" | "sem-ligacao";
  /** Who, how many or where, when there is something to show. */
  readonly detalhe: string;
}

interface ProjetoDaPessoa {
  readonly archivedAt?: string | null | undefined;
  readonly isScratch?: boolean | undefined;
}

/** A folder the person chose and still has open. */
export const projetoAberto = (projeto: ProjetoDaPessoa) =>
  !projeto.archivedAt && projeto.isScratch !== true;

/** The assistants one can talk to: not the ones still being made or deleted. */
export const assistentesProntos = (lista: ListaDosAssistentes): ReadonlyArray<AssistenteNaLista> =>
  lista.assistentes.filter(({ assistente }) => assistente.state === "ready");

/** A list still on its way may yet bring one. */
const porChegar = ({ porDescobrir, maquinas }: ListaDosAssistentes, aqui: EnvironmentId) =>
  porDescobrir ||
  !maquinas.some((maquina) => maquina.environmentId === aqui && maquina.temLista) ||
  maquinas.some((maquina) => !maquina.temLista && aChegar(maquina.aviso));

/** With the vault on another machine, only that one knows the phrase: it is taken as done. */
function cofrePronto(status: JocaVaultStatus): boolean {
  if (status.state === "remote") return true;
  return status.state === "open" && status.recovery?.confirmedAt != null;
}

export function linhasDoResumo(leituras: Leituras): ReadonlyArray<Linha> {
  const linha = (item: Item, passo: Passo, feito: boolean | null, detalhe = ""): Linha => ({
    item,
    passo,
    estado: feito === null ? "a-ler" : feito ? "ligado" : "falta",
    detalhe: feito === true ? detalhe : "",
  });
  const contagem = (item: Item, passo: Passo, quantos: number | null) =>
    linha(item, passo, quantos === null ? null : quantos > 0, String(quantos ?? ""));
  const { agentes, github, google, ferramentas, cofre, projetos, assistentes, aqui } = leituras;
  const prontos = assistentesProntos(assistentes).map(({ assistente }) => assistente.name);
  return [
    contagem("inteligencia", "inteligencia", agentes),
    linha("github", "contas", github === undefined ? null : github !== null, github ?? ""),
    linha("google", "contas", google === null ? null : google.length > 0, google?.join(", ") ?? ""),
    contagem(
      "ferramentas",
      "ferramentas",
      ferramentas?.filter((ferramenta) => ferramenta.enabled).length ?? null,
    ),
    cofre?.state === "remoteUnavailable"
      ? { item: "cofre", passo: "cofre", estado: "sem-ligacao", detalhe: cofre.host?.label ?? "" }
      : linha("cofre", "cofre", cofre === null ? null : cofrePronto(cofre)),
    contagem("projetos", "projetos", projetos?.filter(projetoAberto).length ?? null),
    linha(
      "assistente",
      "assistente",
      prontos.length > 0 ? true : porChegar(assistentes, aqui) ? null : false,
      prontos.join(", "),
    ),
  ];
}
