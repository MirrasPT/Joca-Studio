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
- Um chat só tem três estados: aberto, arquivado ou removido. Saíram «Adiar» e «Concluir».
- Tradutor de pedidos com termos, instruções e tamanho das explicações à escolha.
- Os chats e assistentes mudam definições da máquina e criam assistentes.
- Licenças: o T3 Code numa só linha.
- Com a barra lateral fechada, ficam no topo o sino e o botão «Chats e assistentes».

Prova: testes das partes mudadas e `check:changed` passam; uma revisão independente deu «sim» para
compilar. As correções feitas depois dela têm testes, mas não uma segunda revisão.

## Por provar na app compilada

- Os botões da janelinha, também depois de bloquear o ecrã.
- Uma gravação de ecrã real, os inícios de sessão novos e os bots entre duas máquinas.
- Criar um assistente por conversa, o Tradutor no telemóvel e a página de licenças.
- O sino e o botão novo no topo, sobretudo no Mac, ao lado dos botões da janela.

## Por fechar

- No controlo do computador, a janela de escolher ficheiros fica à frente cerca de 1 segundo.
- O ícone das rotinas no telemóvel.
- Avisos no Android com a app fechada.

## A seguir

1. Compilar a 1.1.5, quando o dono pedir, e provar os pontos acima.
2. Juntar ao principal e publicar, com o «sim» do dono.
