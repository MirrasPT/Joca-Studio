# As três leis do Joca Studio

Regra de revisão do Joca Studio. Vale para quem escreve código neste fork e para os agentes que
o utilizador conduz dentro da app. Uma alteração que quebre uma lei não está pronta.

## As três leis

1. **Nenhum caminho acaba em silêncio.** Todo o estado tem relógio e toda a desistência é reportada.
2. **O estado observa-se, não se espera.** Varreduras periódicas em vez de eventos «done».
3. **O que não se sabe não se inventa.** Escreve-se «desconhecido» em vez de adivinhar.

## Fronteira de autonomia

Quem decide se um agente pergunta é o modo de acesso do chat (pedir aprovação, aceitar edições,
automático, acesso total), e mais nada. Em acesso total nada pergunta: nem comandos, nem envios para
o ramo principal, nem apagar. Vale para chats, bots, subagentes, rotinas e assistentes, com qualquer
fornecedor e entre máquinas (2026-12-28).
Exceção: o cofre usa segredos do dono, por isso preencher uma palavra-passe guardada e pagar com um
cartão guardado perguntam sempre. «Travar tudo» é um botão do dono e para em qualquer modo.

## Como rever uma alteração

- **Lei 1.** Cada espera tem tempo limite e cada falha chega ao utilizador (aviso, estado ou log
  com nome). Um `catch` vazio, uma promessa sem fim ou um estado «a carregar» sem saída são defeitos.
- **Lei 2.** O que depende de um processo externo (agente, servidor, ficheiro) lê o estado atual
  quando precisa dele, em vez de confiar que um evento de fim chegou.
- **Lei 3.** Valores, caminhos, APIs e comportamentos citam a fonte (ficheiro:linha, documentação
  ou medição). O que não se confirmou fica escrito como «desconhecido».
- **Fronteira.** Uma ação nova não acrescenta perguntas: segue o modo de acesso do chat. Só o que
  usa um segredo do cofre tem pergunta própria.
