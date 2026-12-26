// JOCA: JOCA-CHEFE — o texto de `joca_overview`: cada máquina ligada com os projetos e os chats que
// interessam ao JOCA, com os ids para lançar, mandar e ler. Puro; ≤ 8 000 caracteres.
import type { EnvironmentId, OrchestratorMcpThreadListItem, Project } from "@t3tools/contracts";

export const PANORAMA_MAX = 8_000;
const PROJETOS_MAX = 40;
const ARQUIVADOS_MAX = 15;
const FIOS_MAX = 10;
// JOCA: JOCA-V2 — per project: its folder and its latest chats with their real state.
const POR_PROJETO_MAX = 12;
const CHATS_POR_PROJETO = 3;
const MENSAGEM_MAX = 100;

const A_TRABALHAR: ReadonlySet<string> = new Set(["preparing", "queued", "starting", "running"]);
const PARADOS: ReadonlySet<string> = new Set(["failed", "interrupted"]);

type FioNoPanorama = Pick<
  OrchestratorMcpThreadListItem,
  "threadId" | "projectId" | "title" | "status" | "updatedAt" | "relationshipToParent"
> & {
  // JOCA: JOCA-V2 — read from the shell on this machine only; a linked machine's list lacks them.
  readonly pendente?: "pergunta" | "aprovacao" | null;
  readonly porLer?: boolean;
  readonly ultimaMensagem?: string | null;
};

export interface MaquinaNoPanorama {
  readonly label: string;
  /** Null = this machine. */
  readonly environmentId: EnvironmentId | null;
  readonly ligada: boolean;
  readonly projetos: ReadonlyArray<Pick<Project, "id" | "title" | "archivedAt" | "workspaceRoot">>;
  readonly fios: ReadonlyArray<FioNoPanorama>;
}

const lista = (itens: ReadonlyArray<string>, max: number): string => {
  if (itens.length === 0) return "nenhum";
  const resto = itens.length - max;
  return `${itens.slice(0, max).join("; ")}${resto > 0 ? `; +${resto}` : ""}`;
};

const ha = (updatedAt: string, agora: Date): string => {
  const minutos = Math.max(0, Math.floor((agora.getTime() - Date.parse(updatedAt)) / 60_000));
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  return horas < 24 ? `há ${horas} h` : `há ${Math.floor(horas / 24)} d`;
};

const umaLinha = (texto: string) => {
  const limpo = texto.replace(/\s+/g, " ").trim();
  return limpo.length <= MENSAGEM_MAX ? limpo : `${limpo.slice(0, MENSAGEM_MAX - 1)}…`;
};

function estadoDoFio(item: FioNoPanorama): string {
  if (item.pendente != null) {
    return item.pendente === "aprovacao"
      ? "à espera de resposta (aprovação pendente)"
      : "à espera de resposta (pergunta pendente)";
  }
  if (item.status === "waiting") return "à espera de resposta";
  if (A_TRABALHAR.has(item.status)) return "a trabalhar";
  if (PARADOS.has(item.status)) return "parado";
  if (item.porLer === true) return "por ler";
  return item.status === "completed" ? "acabou" : "sem atividade";
}

function textoDaMaquina(maquina: MaquinaNoPanorama, agora: Date): string {
  const cabeca =
    maquina.environmentId === null
      ? `Máquina «${maquina.label}» (esta)`
      : `Máquina «${maquina.label}» (environmentId: ${maquina.environmentId})`;
  // oxlint-disable-next-line t3code/no-em-dash-copy -- Model-facing text fixed by the JOCA-CHEFE contract, not UI copy.
  if (!maquina.ligada) return `${cabeca} — sem ligação`;
  const nomes = new Map(maquina.projetos.map((projeto) => [projeto.id, projeto.title]));
  const ativos = maquina.projetos.filter((projeto) => !projeto.archivedAt);
  const arquivados = maquina.projetos.filter((projeto) => projeto.archivedAt);
  const fio = (item: FioNoPanorama) =>
    `«${item.title}» [${item.threadId}] em ${nomes.get(item.projectId) ?? item.projectId}`;
  const recentes = maquina.fios.toSorted(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
  const grupo = (titulo: string, filtro: (item: FioNoPanorama) => boolean) =>
    `${titulo}: ${lista(recentes.filter(filtro).map(fio), FIOS_MAX)}`;
  return [
    cabeca,
    `Projetos (${ativos.length}): ${lista(
      ativos.map((projeto) => `${projeto.title} [${projeto.id}]`),
      PROJETOS_MAX,
    )}`,
    `Arquivados (${arquivados.length}): ${lista(
      arquivados.map((projeto) => projeto.title),
      ARQUIVADOS_MAX,
    )}`,
    grupo("A trabalhar", (item) => A_TRABALHAR.has(item.status)),
    grupo("À espera do dono", (item) => item.status === "waiting" || item.pendente != null),
    grupo("Parados ou com erro", (item) => PARADOS.has(item.status)),
    porProjeto(maquina, recentes, agora),
  ].join("\n");
}

function porProjeto(
  maquina: MaquinaNoPanorama,
  recentes: ReadonlyArray<FioNoPanorama>,
  agora: Date,
): string {
  const chats = new Map<string, Array<FioNoPanorama>>();
  for (const item of recentes) {
    if (item.relationshipToParent === "subagent") continue;
    const doProjeto = chats.get(item.projectId) ?? [];
    doProjeto.push(item);
    chats.set(item.projectId, doProjeto);
  }
  const projetos = maquina.projetos
    .filter((projeto) => !projeto.archivedAt && chats.has(projeto.id))
    .toSorted(
      (a, b) =>
        Date.parse(chats.get(b.id)![0]!.updatedAt) - Date.parse(chats.get(a.id)![0]!.updatedAt),
    );
  const linhas = projetos.slice(0, POR_PROJETO_MAX).map((projeto) => {
    const fios = chats
      .get(projeto.id)!
      .slice(0, CHATS_POR_PROJETO)
      .map((item) => {
        const ultima =
          item.ultimaMensagem != null && item.ultimaMensagem.trim() !== ""
            ? `, última: «${umaLinha(item.ultimaMensagem)}»`
            : "";
        return `«${item.title}» [${item.threadId}] ${estadoDoFio(item)}, ${ha(item.updatedAt, agora)}${ultima}`;
      });
    return `- ${projeto.title} [${projeto.id}] em ${projeto.workspaceRoot}: ${fios.join("; ")}`;
  });
  const resto = projetos.length - POR_PROJETO_MAX;
  if (resto > 0) linhas.push(`- +${resto} projetos com chats`);
  return ["Por projeto:", ...(linhas.length === 0 ? ["nenhum"] : linhas)].join("\n");
}

export function textoDoEstudio(maquinas: ReadonlyArray<MaquinaNoPanorama>, agora: Date): string {
  const texto = maquinas.map((maquina) => textoDaMaquina(maquina, agora)).join("\n\n");
  return texto.length <= PANORAMA_MAX ? texto : `${texto.slice(0, PANORAMA_MAX - 1)}…`;
}
