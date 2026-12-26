// JOCA: USO — o registo local do uso: uma linha JSON por ferramenta do `/mcp` chamada e por parte
// da interface que o dono abriu, em <stateDir>/joca-uso/AAAA-MM.jsonl. Fica nesta máquina: nada
// sai, e nada de argumentos, mensagens, URLs ou textos de erro — só nomes, origem, resultado e tempo.
// `escreverUso` nunca lança: um disco cheio não pode parar uma ferramenta. Escreve síncrono (uma
// linha por chamada) para a ordem no ficheiro ser a das chamadas.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- one small append beside the tool's answer.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the same pure path helper the CLI uses.
import * as NodePath from "node:path";

const JOCA_USO_DIR = "joca-uso";
const FICHEIRO_DAS_FERRAMENTAS = "ferramentas.json";

/** Quem fez: o dono na interface, o agente de um chat, um subagente, uma rotina ou um cliente externo. */
export type OrigemDoUso = "dono" | "agente" | "subagente" | "rotina" | "cliente";

export interface EventoDeUso {
  /** ISO 8601. */
  readonly t: string;
  readonly tipo: "ferramenta" | "interface";
  readonly nome: string;
  readonly origem: OrigemDoUso;
  readonly provider?: string;
  readonly threadId?: string;
  readonly ok: boolean;
  /** Só uma etiqueta (`_tag` do erro ou `isError`), nunca o texto. */
  readonly erro?: string;
  readonly ms?: number;
}

const NOME_SEGURO = /^[A-Za-z0-9_$./:-]{1,120}$/;
const ETIQUETA_SEGURA = /^[A-Za-z0-9_.:-]{1,60}$/;

const seguro = (valor: string | undefined, padrao: RegExp): string | undefined =>
  valor !== undefined && padrao.test(valor) ? valor : undefined;

/** A linha a gravar, ou null quando o nome não é um nome (texto livre não entra no registo). */
export const linhaDeUso = (evento: EventoDeUso): string | null => {
  if (!NOME_SEGURO.test(evento.nome)) return null;
  const provider = seguro(evento.provider, ETIQUETA_SEGURA);
  const threadId = seguro(evento.threadId, ETIQUETA_SEGURA);
  const erro = evento.ok ? undefined : (seguro(evento.erro, ETIQUETA_SEGURA) ?? "erro");
  return JSON.stringify({
    t: evento.t,
    tipo: evento.tipo,
    nome: evento.nome,
    origem: evento.origem,
    ...(provider === undefined ? {} : { provider }),
    ...(threadId === undefined ? {} : { threadId }),
    ok: evento.ok,
    ...(erro === undefined ? {} : { erro }),
    ...(evento.ms === undefined ? {} : { ms: Math.max(0, Math.round(evento.ms)) }),
  });
};

export const pastaDoUso = (stateDir: string): string => NodePath.join(stateDir, JOCA_USO_DIR);

/** Um ficheiro por mês, para o registo nunca crescer num só ficheiro. */
export const ficheiroDoMes = (pasta: string, iso: string): string =>
  NodePath.join(pasta, `${iso.slice(0, 7)}.jsonl`);

const pastasCriadas = new Set<string>();

const garantirPasta = (pasta: string): boolean => {
  if (pastasCriadas.has(pasta)) return true;
  try {
    NodeFS.mkdirSync(pasta, { recursive: true, mode: 0o700 });
    pastasCriadas.add(pasta);
    return true;
  } catch {
    return false;
  }
};

export const escreverUso = (stateDir: string, eventos: ReadonlyArray<EventoDeUso>): void => {
  const pasta = pastaDoUso(stateDir);
  const porFicheiro = new Map<string, string[]>();
  for (const evento of eventos) {
    const linha = linhaDeUso(evento);
    if (linha === null) continue;
    const ficheiro = ficheiroDoMes(pasta, evento.t);
    porFicheiro.set(ficheiro, [...(porFicheiro.get(ficheiro) ?? []), linha]);
  }
  if (porFicheiro.size === 0 || !garantirPasta(pasta)) return;
  for (const [ficheiro, linhas] of porFicheiro) {
    try {
      NodeFS.appendFileSync(ficheiro, `${linhas.join("\n")}\n`, { mode: 0o600 });
    } catch {
      // Disco cheio ou pasta apagada: o registo perde esta linha, a ferramenta não.
    }
  }
};

/** Os nomes das ferramentas que este servidor oferece, para o resumo saber as nunca usadas. */
const ferramentasConhecidas = new Set<string>();
let gravadas = -1;

export const conhecerFerramenta = (nome: string): void => {
  if (NOME_SEGURO.test(nome)) ferramentasConhecidas.add(nome);
};

export const gravarFerramentasConhecidas = (stateDir: string): void => {
  if (ferramentasConhecidas.size === gravadas) return;
  const pasta = pastaDoUso(stateDir);
  if (!garantirPasta(pasta)) return;
  try {
    NodeFS.writeFileSync(
      NodePath.join(pasta, FICHEIRO_DAS_FERRAMENTAS),
      `${JSON.stringify([...ferramentasConhecidas].toSorted(), null, 2)}\n`,
      { mode: 0o600 },
    );
    gravadas = ferramentasConhecidas.size;
  } catch {
    // Tenta outra vez na próxima chamada.
  }
};
