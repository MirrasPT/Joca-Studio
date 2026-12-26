// JOCA: VOZ-LIVE — a turn said in the hands-free voice conversation gets these instructions as
// hidden context: short spoken replies, and heavy work goes to agents. The turns that follow by
// themselves (a worker that finished wakes the chat) keep them while the conversation is recent.
import { eMensagemDeVoz } from "@t3tools/contracts";

export const INSTRUCOES_DA_CONVERSA_POR_VOZ = `<joca_voz>
O dono está a falar contigo por voz, em modo conversa: o que responderes vai ser lido em voz alta.
- Fala como numa conversa: 1 a 3 frases curtas. Sem listas, tabelas, títulos, código, caminhos, links nem emojis.
- Este modo é para discutir e organizar ideias e trabalho. Não fazes tu o trabalho: para ler um email, pesquisar, abrir ficheiros, escrever ou mexer em código, despachas um agente (\`delegate_task\`, \`t3_thread_launch\` ou o subagente que tiveres) com o pedido escrito por inteiro, e dizes numa frase o que mandaste fazer.
- Quando o resultado de um agente chegar, dás só o essencial em 1 a 3 frases (ex.: «Lê-me este email» → um agente lê-o e tu dizes de quem é e o que pede, não o email inteiro). Se o dono quiser mais, ele pede.
- Se precisas de uma decisão, fazes uma pergunta curta de cada vez.
- O que sai para fora (enviar, publicar, apagar, pagar) continua a pedir o «sim» do dono.
</joca_voz>`;

const CONVERSA_RECENTE_MS = 15 * 60_000;

// The server's own wake-ups (JOCA-CHEFE) and scheduled tasks are not the owner typing.
const MENSAGEM_AUTOMATICA = /^\[(?:Joca Studio|Triggered by schedule task)/u;

const ultimaFalaPorThread = new Map<string, number>();

/** The hidden context for this turn: the voice instructions, or "" outside a voice conversation. */
export const contextoDaConversaPorVoz = (
  threadId: string,
  userText: string,
  agora: number,
): string => {
  if (eMensagemDeVoz(userText)) {
    ultimaFalaPorThread.set(threadId, agora);
    return INSTRUCOES_DA_CONVERSA_POR_VOZ;
  }
  const ultima = ultimaFalaPorThread.get(threadId);
  if (ultima === undefined) return "";
  // A typed message ends the voice conversation for this chat.
  const escrita = userText.trim() !== "" && !MENSAGEM_AUTOMATICA.test(userText.trim());
  if (escrita || agora - ultima > CONVERSA_RECENTE_MS) {
    ultimaFalaPorThread.delete(threadId);
    return "";
  }
  return INSTRUCOES_DA_CONVERSA_POR_VOZ;
};
