# As três leis do Joca Studio

Regra de revisão do Joca Studio. Vale para quem escreve código neste fork e para os agentes que
o utilizador conduz dentro da app. Uma alteração que quebre uma lei não está pronta.

## As três leis

1. **Nenhum caminho acaba em silêncio.** Todo o estado tem relógio e toda a desistência é reportada.
2. **O estado observa-se, não se espera.** Varreduras periódicas em vez de eventos «done».
3. **O que não se sabe não se inventa.** Escreve-se «desconhecido» em vez de adivinhar.

## Fronteira de autonomia

O que fica na máquina faz-se sem perguntar: ler, commit local, iniciar trabalho.
O que sai dela pede OK: juntar ou enviar para o ramo principal, email, publicar, deploy, apagar, migrações.
Enviar os outros ramos e abrir PRs num repositório privado não pede (2026-12-23).
Exceção: num chat em modo YOLO, que só o dono liga, só os pagamentos pedem; o que é recusado
continua recusado. Uma ordem de outro chat, rotina ou máquina confirma-se uma vez (2026-12-27).

## Como rever uma alteração

- **Lei 1.** Cada espera tem tempo limite e cada falha chega ao utilizador (aviso, estado ou log
  com nome). Um `catch` vazio, uma promessa sem fim ou um estado «a carregar» sem saída são defeitos.
- **Lei 2.** O que depende de um processo externo (agente, servidor, ficheiro) lê o estado atual
  quando precisa dele, em vez de confiar que um evento de fim chegou.
- **Lei 3.** Valores, caminhos, APIs e comportamentos citam a fonte (ficheiro:linha, documentação
  ou medição). O que não se confirmou fica escrito como «desconhecido».
- **Fronteira.** Uma ação nova que sai da máquina passa por um pedido de aprovação; uma ação local
  não acrescenta perguntas.
