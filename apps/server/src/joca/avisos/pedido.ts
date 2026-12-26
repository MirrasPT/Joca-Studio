// Joca Studio: o que um aviso pode deixar aprovar, visto o pedido que leva.
import { JOCA_REQUEST_MAX, type JocaNotice, type JocaRequestHidden } from "@t3tools/contracts";
import { textoCortado } from "@t3tools/shared/approvalText";

import { argumentosPorInteiro, limparSegredos } from "../assistente/reg/segredos.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import type { Lingua } from "../gasto/frases.ts";
import type { PedidoDoFornecedor } from "../permissoes/classificar.ts";
const PERIGOSOS: ReadonlySet<string> = new Set(["pay", "buy", "delete"]);

/** Paying, buying and deleting are confirmed on the card, never from a notification. */
export const comConfirmacao = (tipo: string | null | undefined): { readonly confirm?: true } =>
  tipo != null && PERIGOSOS.has(tipo) ? { confirm: true } : {};

/**
 * Only a whole command can be read in a notice. A file to change, a tool or a reason alone does not
 * say what would be done: the notice only opens the chat.
 */
export const pedidoPorLer = (
  item:
    | {
        readonly type: string;
        readonly requestKind?: string;
        readonly prompt?: string | undefined;
        readonly wholeCommand?: true;
      }
    | undefined,
): boolean =>
  item?.requestKind !== "command" || item.prompt === undefined || item.wholeCommand !== true;

const SO_ACOMPANHA: ReadonlySet<string> = new Set([
  "command",
  "description",
  "timeout",
  "run_in_background",
  "cwd",
]);

/** A command and nothing that changes what running it means. */
export const soLevaComando = (argumentos: unknown): boolean => {
  const campos = (argumentos ?? {}) as { readonly command?: unknown };
  return (
    typeof campos.command === "string" &&
    Object.keys(campos).every((campo) => SO_ACOMPANHA.has(campo))
  );
};

/** A value on its own says nothing: it counts with its name, or quoted in a sentence of ours. */
const temValor = (texto: string, chave: string, valor: unknown): boolean => {
  if (texto.includes(`${JSON.stringify(chave)}:${JSON.stringify(valor) ?? ""}`)) return true;
  if (typeof valor === "string") {
    return (
      valor !== "" &&
      (texto.includes(`«${valor}»`) ||
        (/^https?:\/\/\S+$/iu.test(valor) && ` ${texto} `.includes(` ${valor} `)))
    );
  }
  return typeof valor === "object" && valor !== null && Object.keys(valor).length > 0
    ? dizOsArgumentos(texto, valor)
    : valor === undefined;
};

/** A call to a service is said as «METHOD path», with its body quoted whole after it. */
const dizOPedido = (texto: string, argumentos: object): boolean => {
  const { method, path, body, ...resto } = argumentos as Record<string, unknown>;
  return (
    Object.keys(resto).length === 0 &&
    typeof method === "string" &&
    typeof path === "string" &&
    texto.includes(`«${method} ${path}»`) &&
    (body === undefined || texto.includes(`«${JSON.stringify(body)}»`))
  );
};

/** Whether `texto` has every value of a call that is not a plain command. */
export const dizOsArgumentos = (texto: string, argumentos: unknown): boolean =>
  typeof argumentos === "object" && argumentos !== null
    ? dizOPedido(texto, argumentos) ||
      Object.entries(argumentos).every(([chave, valor]) => temValor(texto, chave, valor))
    : argumentos === undefined || argumentos === null;

/** Whether a card shows all of `texto`: longer than one takes, or cut by it, nobody may approve. */
export const cabeNoCartao = (texto: string): boolean =>
  texto.length <= JOCA_REQUEST_MAX && !textoCortado(texto);

export const MOTIVO_POR_LER =
  "Este pedido é comprido demais para a pessoa o ler inteiro antes de aprovar, por isso não corre. Parte-o em passos mais curtos.";

/** What a card says of a call, and the call itself. */
export interface PedidoDaChamada {
  /** With what may be a secret hidden: for the card, the notice and the database. */
  readonly mostrado: string;
  /** All of it, as it runs. Only for `inteiros.ts`. */
  readonly inteiro: string;
  readonly tapado: boolean;
}

const juntarChamada = (frase: string, chamada: string): string => {
  const eco = /^[\w.-]+: /u.exec(frase)?.[0];
  return eco !== undefined && chamada.includes(frase.slice(eco.length))
    ? chamada
    : frase.includes(chamada)
      ? frase
      : `${frase}\n\n${chamada}`;
};

const comandoDaChamada = ({ superficie, argumentos }: PedidoAoTravao): string | null => {
  if (soLevaComando(argumentos)) return (argumentos as { readonly command: string }).command;
  if (superficie !== "fornecedor") return null;
  const { requestKind, prompt, diff, chamada } = argumentos as PedidoDoFornecedor;
  // As `classificar.ts` describes a tool that is known by its name: that name, then its arguments.
  if (chamada && !/^file-/u.test(requestKind)) return [prompt, chamada].filter(Boolean).join(" ");
  return [prompt ?? "", ...(diff ? [diff] : []), ...(chamada ? [chamada] : [])].join("\n\n");
};

/** The call as it runs: its command, or its tool and all the arguments. */
const chamadaCrua = (pedido: PedidoAoTravao): string =>
  comandoDaChamada(pedido) ?? `${pedido.ferramenta}: ${JSON.stringify(pedido.argumentos) ?? ""}`;

/** Asked before anything is cleaned: a call no card holds is refused without that work. */
export const cabeAChamada = (pedido: PedidoAoTravao): boolean => cabeNoCartao(chamadaCrua(pedido));

/**
 * What the person reads before saying yes: `frase`, as it was written, and all of the call. Null
 * when no card could show all of it: then nobody may approve it.
 */
export const pedidoPorInteiro = (
  pedido: PedidoAoTravao,
  frase: string,
  /** The same sentence as the call may carry it, before it was said in the person's language. */
  original = frase,
  /** What it does, in plain words, above all the rest. Nothing of the call is in it. */
  emCima = "",
): PedidoDaChamada | null => {
  const { ferramenta, argumentos } = pedido;
  const comando = comandoDaChamada(pedido);
  const crua = chamadaCrua(pedido);
  const porCima = emCima === "" ? "" : `${emCima}\n`;
  const inteiro = porCima + juntarChamada(frase, crua);
  if (!cabeNoCartao(inteiro)) return null;
  const limpa =
    comando === null
      ? `${ferramenta}: ${argumentosPorInteiro(ferramenta, argumentos)}`
      : limparSegredos(comando);
  const tapado = limpa !== crua || limparSegredos(frase) !== frase;
  const mostrado =
    porCima +
    juntarChamada(
      limparSegredos(frase),
      comando === null
        ? `${ferramenta}: ${argumentosPorInteiro(ferramenta, argumentos, original)}`
        : limpa,
    );
  return { mostrado, inteiro: tapado ? inteiro : mostrado, tapado };
};

/** For a request kept before this server showed it whole, or one no card can show. */
export const soSeRecusa = (lingua: Lingua): string =>
  lingua === "pt"
    ? "Este pedido não se pode mostrar inteiro, por isso só se pode recusar. Pede-o outra vez."
    : "This request cannot be shown whole, so it can only be declined. Ask for it again.";

/** To a «sim» with no proof that this device was shown all of the request. */
export const semProvaDeLeitura = (lingua: Lingua): string =>
  lingua === "pt"
    ? "Nada foi aprovado. Responde outra vez; se a app não tiver «Mostrar tudo», atualiza-a."
    : "Nothing was approved. Answer again; if the app has no “Show all”, update it.";

/** What the body of a notice holds. */
export const MAX_CORPO = 1200;

/** The text of a notice, already clean, and whether it is all there. */
export const textoDoAviso = (
  corpo: string,
  hidden?: JocaRequestHidden,
): Pick<JocaNotice, "body" | "incomplete" | "hidden"> => ({
  body: corpo.length <= MAX_CORPO ? corpo : `${corpo.slice(0, MAX_CORPO - 1)}…`,
  ...(hidden === undefined && corpo.length <= MAX_CORPO ? {} : { incomplete: true }),
  ...(hidden === undefined ? {} : { hidden }),
});
