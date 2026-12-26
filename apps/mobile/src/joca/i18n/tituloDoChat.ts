// Joca Studio (M-C10): um chat sem título vem do servidor como «New thread» (dado, nunca se muda: o
// servidor compara com ele). Só esse texto (sem distinção de maiúsculas: há chats «New Thread») se traduz
// ao mostrar, como no desktop (`camada.ts`).
import { jocaTexto_t } from "./texto";

const TITULO_POR_OMISSAO = "New thread";

export function jocaTituloDoChat(titulo: string): string {
  return titulo.trim().toLowerCase() === TITULO_POR_OMISSAO.toLowerCase()
    ? jocaTexto_t(TITULO_POR_OMISSAO)
    : titulo;
}
