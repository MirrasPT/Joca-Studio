// oxlint-disable effecttsgo/node-builtin-import -- o registo escreve síncrono, sem fibra, a partir de qualquer passo.
// oxlint-disable effecttsgo/global-date -- a hora local de cada linha, fora de qualquer fibra.
// Joca Studio — ATUALIZAR: registo próprio das atualizações em `<casa>/.joca-studio-copias/atualizacoes.log`,
// uma linha por passo (`data\tnível\tmensagem\tatributos`). Só se liga nas builds empacotadas
// (AtualizadorMac.ts `layer`); desligado (testes do T3, dev) não escreve nada.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";

export const FICHEIRO_REGISTO = "atualizacoes.log";
const MAX_BYTES = 1024 * 1024;
const MAX_ATRIBUTOS = 300;

type Nivel = "info" | "aviso" | "erro";

let pasta: string | null = null;

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** `AAAA-MM-DD HH:MM:SS` na hora local, como o `date` do ajudante do Mac. */
function carimbo(agora: Date): string {
  return (
    `${agora.getFullYear()}-${doisDigitos(agora.getMonth() + 1)}-${doisDigitos(agora.getDate())} ` +
    `${doisDigitos(agora.getHours())}:${doisDigitos(agora.getMinutes())}:${doisDigitos(agora.getSeconds())}`
  );
}

const numaLinha = (texto: string) => texto.replace(/[\t\r\n]+/g, " ");

export function ligarRegistoJoca(pastaCopias: string, versao: string): void {
  pasta = pastaCopias;
  try {
    NodeFS.mkdirSync(pastaCopias, { recursive: true });
  } catch {
    // Sem pasta, cada linha falha em silêncio e o log do T3 continua a receber a mesma mensagem.
  }
  registarAtualizacao("info", `arranque v${versao}`);
}

export function registoJocaLigado(): boolean {
  return pasta !== null;
}

/** Síncrono e nunca lança: o registo não pode derrubar o atualizador. */
export function registarAtualizacao(
  nivel: Nivel,
  mensagem: string,
  atributos?: Record<string, unknown>,
): void {
  if (pasta === null) return;
  try {
    const ficheiro = NodePath.join(pasta, FICHEIRO_REGISTO);
    try {
      if (NodeFS.statSync(ficheiro).size > MAX_BYTES) {
        NodeFS.renameSync(ficheiro, `${ficheiro}.1`);
      }
    } catch {
      // Ainda não existe: a primeira linha cria-o.
    }
    let extra = "";
    if (atributos !== undefined && Object.keys(atributos).length > 0) {
      try {
        extra = numaLinha(JSON.stringify(atributos)).slice(0, MAX_ATRIBUTOS);
      } catch {
        extra = "[atributos ilegíveis]";
      }
    }
    NodeFS.appendFileSync(
      ficheiro,
      `${carimbo(new Date())}\t${nivel}\t${numaLinha(mensagem)}\t${extra}\n`,
    );
  } catch {
    // Disco cheio ou pasta sem permissão: a mesma mensagem segue no log do T3 (comRegisto).
  }
}

type Anotacoes = Record<string, unknown>;
interface LoggerDeComponente {
  readonly logInfo: (mensagem: string, anotacoes?: Anotacoes) => Effect.Effect<void>;
  readonly logWarning: (mensagem: string, anotacoes?: Anotacoes) => Effect.Effect<void>;
  readonly logError: (mensagem: string, anotacoes?: Anotacoes) => Effect.Effect<void>;
}

/** O mesmo logger; cada linha também vai para o registo quando ele está ligado. */
export function comRegisto<L extends LoggerDeComponente>(logger: L): L {
  const duplicar =
    (nivel: Nivel, original: LoggerDeComponente["logInfo"]) =>
    (mensagem: string, anotacoes?: Anotacoes) =>
      Effect.sync(() => registarAtualizacao(nivel, mensagem, anotacoes)).pipe(
        Effect.andThen(original(mensagem, anotacoes)),
      );
  return {
    ...logger,
    logInfo: duplicar("info", logger.logInfo),
    logWarning: duplicar("aviso", logger.logWarning),
    logError: duplicar("erro", logger.logError),
  };
}
