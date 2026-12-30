# Progresso

Estado a 2026-12-30. Versão publicada e em uso: 1.1.4. Em construção: 1.1.5, por compilar.

## 1.1.5, já no ramo de trabalho

- O resultado de um bot chega ao chat que o lançou, e as ligações deixam de ficar presas.
- Meta e TryPost nos MCP Rápidos.
- Rotinas num ícone em baixo, no computador, em vez de no fim da lista de chats.
- Botões da janelinha do controlo do computador; se ela rebentar ao abrir, volta uma vez.
- Controlo do computador por trás das outras janelas.
- Gravação de ecrã: a imagem é a do momento marcado, mesmo com o ecrã parado.
- Um chat parado só é guardado outra vez quando houve trabalho, incluindo o de rotinas e bots.

Prova: testes das partes mudadas e `check:changed` passam; uma revisão independente deu «sim» para
compilar. As correções feitas depois dela têm testes, mas não uma segunda revisão.

## Por provar na app compilada

- Os botões da janelinha, também depois de bloquear o ecrã.
- Uma gravação de ecrã real, os inícios de sessão novos e os bots entre duas máquinas.

## Por fechar

- No controlo do computador, a janela de escolher ficheiros fica à frente cerca de 1 segundo.
- O ícone das rotinas no telemóvel.
- Avisos no Android com a app fechada.

## A seguir

1. Compilar a 1.1.5 e provar os pontos acima.
2. Juntar ao principal e publicar, com o «sim» do dono.
