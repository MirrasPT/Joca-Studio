// The words for what the voice conversation says by itself, the same on every client. Short,
// local and free: no model writes them.
import type { Atividade, Frase, PedidoPorVoz } from "@t3tools/shared/jocaConversa";
import { temCodigo } from "@t3tools/shared/jocaFala";
// The app's `useGT()`, on the web and on the phone.
import type { GT } from "gt-i18n";
/**
 * These are spoken, so a layer that translates the page never sees them: it is asked here. The web
 * has one; the phone's words are already translated.
 */
type Dito = (texto: string) => string;
const comoEsta: Dito = (texto) => texto;

// A request's words are often the call itself, a command or its arguments: shown, not read.
// What the server writes before the call: who receives, and that outside text was just read.
const ANTES_DA_CHAMADA = /^(?:Para: .*?\. )?(?:Depois de ler conteúdo de fora\. )?/u;

/** Said once where a reply or a request has something that is only shown. */
export const noChat = (gt: GT, dito: Dito = comoEsta): string => dito(gt`It's in the chat.`);

function pedidoDito(gt: GT, pedido: PedidoPorVoz, dito: Dito): string {
  const name = pedido.quem ?? dito(gt`The assistant`);
  const pede = dito(gt`${{ name }} wants to ${{ action: pedido.acao }}.`);
  if (!pedido.porVoz)
    return `${pede} ${dito(gt`This one is only approved on screen. To refuse it, say no; to approve it, confirm on screen.`)}`;
  const { detalhe } = pedido;
  const lido = temCodigo(detalhe)
    ? `${detalhe.match(ANTES_DA_CHAMADA)![0]}${noChat(gt, dito)}`
    : detalhe;
  return `${pede} ${lido} ${dito(gt`Do you approve it, just this once?`)}`;
}

export function textoDaFrase(
  gt: GT,
  frase: Frase,
  agora: Date,
  locale: string,
  dito: Dito = comoEsta,
): string {
  const aFazer = (atividade: Atividade | null): string => {
    switch (atividade) {
      case "comandos":
        return dito(gt`I'm running a command.`);
      case "alterar-ficheiros":
        return dito(gt`I'm changing files.`);
      case "procurar":
        return dito(gt`I'm searching the files.`);
      case "internet":
        return dito(gt`I'm searching the internet.`);
      case "ler":
        return dito(gt`I'm reading files.`);
      case "agente":
        return dito(gt`I have an agent working on it.`);
      case "plano":
        return dito(gt`I'm making a plan.`);
      case "ferramenta":
        return dito(gt`I'm using a tool.`);
      case "pensar":
        return dito(gt`I'm still thinking.`);
      case null:
        return dito(gt`I'm still working on it.`);
    }
  };
  switch (frase.tipo) {
    case "vou-ver":
      return (
        [dito(gt`Let me check.`), dito(gt`One moment.`), dito(gt`I'm on it.`)][frase.variante] ?? ""
      );
    case "aviso":
    case "a-fazer":
      return aFazer(frase.atividade);
    case "ainda-nao":
      return `${dito(gt`Not yet.`)} ${aFazer(frase.atividade)}`;
    case "feito":
      return dito(gt`It's done.`);
    case "sim-feito":
      return dito(gt`Yes, it's done.`);
    case "erro":
      return dito(gt`It didn't work: there was an error. See the chat.`);
    case "acabou-com-erro":
      return dito(gt`The last request ended with an error.`);
    case "parei":
      return dito(gt`I stopped.`);
    case "parei-antes":
      return dito(gt`I stopped before finishing.`);
    case "pergunta":
      return dito(gt`I need your answer in the chat.`);
    case "nada":
      return dito(gt`I'm not doing anything right now.`);
    case "horas": {
      const horas = agora.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
      return dito(gt`Time now: ${horas}.`);
    }
    case "permissao":
      return pedidoDito(gt, frase.pedido, dito);
    case "aprovado":
      return dito(gt`Approved, just this once.`);
    case "recusado":
      return dito(gt`Refused.`);
    case "no-ecra":
      return dito(gt`Confirm that one on screen.`);
    case "resposta":
      return frase.texto;
  }
}
