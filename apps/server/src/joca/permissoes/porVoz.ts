// Joca Studio: what a spoken «sim» may approve, once. It starts from «no»: only one command of the
// closed list, run in the chat's own folder and said word for word, passes. Everything else is
// confirmed on screen.
import type { JocaCapability } from "@t3tools/contracts";
import { temCodigo } from "@t3tools/shared/jocaFala";
import { readAloudText } from "@t3tools/shared/read-aloud";

import { FERRAMENTAS_DE_TERMINAL } from "../assistente/reg/regras/classificar.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { soLevaComando } from "../avisos/pedido.ts";
import { comandosDaChamada } from "../comandos/chamada.ts";
import { barras } from "./caminhos.ts";
import { lerPedidoDeComando, type PedidoDoFornecedor } from "./classificar.ts";

/** A closed list: a capability added without a line here does not compile. */
export const PASSA_POR_VOZ: Record<JocaCapability, (tipoDeAlvo: string) => boolean> = {
  send: (tipoDeAlvo) => tipoDeAlvo !== "mcp",
  // The first preview of a project stays allowed for good: that is chosen on screen.
  publish: (tipoDeAlvo) => tipoDeAlvo !== "preview" && tipoDeAlvo !== "mcp",
  access: (tipoDeAlvo) => tipoDeAlvo === "terminal",
  delete: () => false,
  pay: () => false,
  buy: () => false,
};

/**
 * No shell syntax, quotes, line breaks or signs that are not said as they are. Only unaccented
 * Latin letters: a letter of another alphabet can sound and look like one of these.
 */
const COMANDO = /^[A-Za-z0-9 .,:@_/-]{1,200}$/u;
/**
 * The closed list: program, subcommand and nothing else: `npm publish dist` is a package named
 * `dist`, not the folder. Left out because they cannot pass anyway: `git push` and `gh` (their card
 * says the GitHub rule's sentence, never the command), `vercel deploy` (a preview, or `--prod`,
 * which is read as code) and every other `--option`.
 */
const NA_LISTA = /^(?:(?:npm|pnpm|yarn) publish|netlify deploy)$/u;

/** The one command a call is, with nothing else in it; null for anything else. */
const comandoUnico = (pedido: PedidoAoTravao) => {
  const { superficie, ferramenta, argumentos, pasta } = pedido;
  if (superficie === "fornecedor") {
    const doPedido = argumentos as PedidoDoFornecedor;
    if (doPedido.requestKind !== "command") return null;
    const { comando, cwd, rede } = lerPedidoDeComando(doPedido.prompt ?? "");
    // The host it asks to reach would go unsaid.
    return rede === null
      ? { rotulo: "terminal", texto: comando, pasta: cwd ?? pasta ?? null }
      : null;
  }
  if (superficie !== "claude" || !FERRAMENTAS_DE_TERMINAL.has(ferramenta)) return null;
  if (!soLevaComando(argumentos)) return null;
  const [um, ...mais] = comandosDaChamada({ ...pedido, superficie });
  return um === undefined || mais.length > 0
    ? null
    : { rotulo: ferramenta, texto: um.texto, pasta: um.pasta };
};

const normal = (pasta: string) => {
  const escrita = barras(pasta).replace(/(?<=.)\/+$/u, "");
  return /^[a-z]:/iu.test(escrita) ? escrita.toLowerCase() : escrita;
};

/**
 * Whether one «sim» out loud may let this call through. `faltas` is everything that «sim» would
 * allow, `descricao` what the card says of it and the voice reads, `antes` what the card says ahead
 * of the command, and `pasta` the chat's own folder.
 */
export function aprovaPorVoz(
  pedido: PedidoAoTravao,
  faltas: ReadonlyArray<{
    readonly capability: JocaCapability;
    readonly target: string;
    readonly destinatarios?: ReadonlyArray<string> | null | undefined;
  }>,
  descricao: string,
  { antes, pasta }: { readonly antes: ReadonlyArray<string>; readonly pasta: string | null },
): boolean {
  const [falta, ...mais] = faltas;
  if (falta === undefined || mais.length > 0) return false;
  if (!PASSA_POR_VOZ[falta.capability](falta.target.split(":", 1)[0]!)) return false;
  // A message is approved knowing who gets it.
  if (falta.capability === "send" && !falta.destinatarios?.length) return false;
  const comando = comandoUnico(pedido);
  if (comando === null || !COMANDO.test(comando.texto) || !NA_LISTA.test(comando.texto)) {
    return false;
  }
  if (comando.pasta !== null && (pasta === null || normal(comando.pasta) !== normal(pasta))) {
    return false;
  }
  // The card holds exactly the command, with nothing cut, and the voice reads exactly the card.
  if (descricao.includes("…") || temCodigo(descricao)) return false;
  if (descricao !== [...antes, `${comando.rotulo}: ${comando.texto}`].join(" ")) return false;
  const dito = readAloudText(descricao, true);
  return dito === descricao || dito === `${descricao}.`;
}
