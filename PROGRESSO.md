# Progresso

Estado a 2026-12-24. Versão instalada em uso: 1.0.30. Em construção: 1.1.0.

## Feito e junto à base da versão nova

Assistentes com secretária própria (computador e telemóvel), bots, rotinas e alarmes, permissões,
cofre, cópias e mudança de máquina, memória, avisos, conversa por voz, áudios em fila, tradutor de
pedidos, voz fora da app, ecrã, controlo do computador, computador dos assistentes, ficheiros,
GitHub, Definições, gasto e o guia da primeira vez.

«Junto» quer dizer que o código está na base, com testes. Não quer dizer provado no ecrã.

## Por provar ou por fechar

- Percurso de uma pessoa nova no ecrã: a ser testado.
- Controlo do computador: nunca provado num ecrã verdadeiro com um agente verdadeiro.
- Computador dos assistentes: os assistentes já têm ferramentas para o usar; no macOS não foi
  verificado.
- iPhone: não compila sem o Xcode. Avisos com a app fechada no Android pedem um ficheiro
  `google-services` que a compilação de ensaio não tem.

## A seguir

1. Acabar a separação do T3: nomes, identificadores visíveis e a nuvem deles.
2. A versão-ponte 1.1.0: a 1.0.30 instalada recebe-a pela atualização normal; a partir dela, a app
   procura versões no repositório novo.
3. Ensaio de 1.0.30 para 1.1.0 e de 1.1.0 para 1.1.1, numa instalação à parte, com dados inventados.
4. Primeiro envio do código para o repositório público, depois de procurar segredos e dados
   pessoais.
