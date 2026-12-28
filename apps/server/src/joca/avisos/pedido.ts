// Joca Studio: o que um aviso pode deixar aprovar, visto o pedido que leva.
import { JOCA_REQUEST_MAX, type JocaNotice, type JocaRequestHidden } from "@t3tools/contracts";
import { textoCortado } from "@t3tools/shared/approvalText";

import { argumentosPorInteiro, limparSegredos } from "../assistente/reg/segredos.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import type { Lingua } from "../gasto/frases.ts";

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

/** Whether a card shows all of `texto`: longer than one takes, or cut by it, nobody may approve. */
export const cabeNoCartao = (texto: string): boolean =>
  texto.length <= JOCA_REQUEST_MAX && !textoCortado(texto);

export const MOTIVO_POR_LER =
  "Este pedido é comprido demais para a pessoa o ler inteiro antes de aprovar, por isso não corre. Parte-o em passos mais curtos.";

/** What a card says of a call, and the call itself. */
interface PedidoDaChamada {
  /** With what may be a secret hidden: for the card, the notice and the database. */
  readonly mostrado: string;
  /** All of it, as it runs. Only for `inteiros.ts`. */
  readonly inteiro: string;
  readonly tapado: boolean;
}

/**
 * What the person reads before saying yes: `frase`, as it was written, and all of the call. Null
 * when no card could show all of it: then nobody may approve it.
 */
export const pedidoPorInteiro = (
  { ferramenta, argumentos }: PedidoAoTravao,
  frase: string,
): PedidoDaChamada | null => {
  const inteiro = `${frase}\n\n${ferramenta}: ${JSON.stringify(argumentos) ?? ""}`;
  if (!cabeNoCartao(inteiro)) return null;
  const mostrado = `${limparSegredos(frase)}\n\n${ferramenta}: ${argumentosPorInteiro(argumentos)}`;
  return { mostrado, inteiro, tapado: mostrado !== inteiro };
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
