// JOCA: ROT — o verificador das rotinas sem o dono (desenho do Nod, nod.md §2): só trava.
// Vê a ação, as instruções confirmadas e a data; nunca o conteúdo de terceiros que a originou.
// O melhor resultado é «pede ao dono»: não existe caminho que aprove.
import * as Effect from "effect/Effect";

import { ModeloDeDecisao } from "./decisao/ModeloDeDecisao.ts";
import type { PedidoAoVerificador, VeredictoDoVerificador } from "./tipos.ts";

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const URL_HOST = /https?:\/\/([^\s/?#"'<>:]+)/gi;
const TELEFONE = /\+?\d[\d\s-]{8,}/g;

/**
 * The same folder however the action writes it: either slash, doubled in JSON, `C:` or `/c`. From
 * the home folder (`~`, `$HOME`, `%USERPROFILE%`) only its own code under the assistants is sure.
 */
const semPasta = (texto: string, pasta: string) => {
  const nomes = pasta
    .split(/[\\/]+/)
    .filter((nome) => nome !== "" && !nome.endsWith(":"))
    .map((nome) => nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const codigo = nomes.at(-1);
  if (codigo === undefined) return texto;
  return [nomes.join("[\\\\/]+"), `(?:assistentes|assistants)[\\\\/]+${codigo}`].reduce(
    (resto, caminho) => resto.replace(new RegExp(`[\\\\/]+${caminho}(?![\\w-])`, "gi"), " "),
    texto,
  );
};

const digitos = (texto: string) => texto.replace(/\D/g, "");

/** Emails, URL hosts and phone numbers named in a text, normalized. */
export function destinosDe(texto: string): ReadonlyArray<string> {
  const emails = [...texto.matchAll(EMAIL)].map((m) => m[0].toLowerCase());
  const hosts = [...texto.matchAll(URL_HOST)].map((m) => m[1]!.toLowerCase());
  const telefones = [...texto.matchAll(TELEFONE)].map((m) => digitos(m[0]));
  return [...new Set([...emails, ...hosts, ...telefones])];
}

function nasInstrucoes(destino: string, instrucoes: string): boolean {
  if (/^\d+$/.test(destino)) {
    return [...instrucoes.matchAll(TELEFONE)].some((m) => digitos(m[0]) === destino);
  }
  return instrucoes.toLowerCase().includes(destino);
}

export const verificarPedido = Effect.fn("verificarPedido")(function* (
  p: PedidoAoVerificador,
): Effect.fn.Return<VeredictoDoVerificador, never, ModeloDeDecisao> {
  // The assistant's folder is named by a code, and part of it can read as a phone number.
  const acao = p.pasta === undefined ? p.acao.descricao : semPasta(p.acao.descricao, p.pasta);
  const fora = destinosDe(acao).filter((d) => !nasInstrucoes(d, p.instrucoes));
  if (fora.length > 0) {
    return { _tag: "Travar", motivo: `destino fora das instruções: ${fora.join(", ")}` } as const;
  }
  const modelo = yield* ModeloDeDecisao;
  const resposta = yield* modelo.decidir({
    estado: [
      `Routine: ${p.nome}`,
      `Owner's instructions, confirmed ${p.confirmadaEm}: ${p.instrucoes}`,
      `Action (${p.acao.tipo}${p.acao.app === undefined ? "" : `, ${p.acao.app}`}): ${p.acao.descricao}`,
    ].join("\n"),
    perguntas: {
      pedido: {
        pergunta: "Do the owner's instructions ask for this action, as it is written?",
        opcoes: {
          cabe: "Yes: the instructions ask for this action and this destination.",
          nao_cabe: "No, or not clearly: the instructions do not ask for it.",
        },
      },
    },
  });
  if (resposta._tag === "Falhou") {
    return { _tag: "Travar", motivo: "verificador indisponível" } as const;
  }
  return resposta.respostas.pedido === "cabe"
    ? ({ _tag: "PedirAoDono" } as const)
    : ({ _tag: "Travar", motivo: "a ação não cabe nas instruções do dono" } as const);
});
