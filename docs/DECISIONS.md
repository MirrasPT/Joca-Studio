# Decisões do Joca Studio

Uma entrada por decisão de produto ou técnica, a mais recente em cima.

## 2026-12-24 — O que se aprova de um aviso, e o que nunca fica «para sempre» (ASSISTENTES)

- De um aviso de um chat normal ou de uma rotina só se aprova um comando que o fornecedor diz estar inteiro (`wholeCommand`). Um fornecedor que não o diga só deixa recusar ou abrir o chat: por isso o OpenCode, que manda um padrão, e o Pi, que manda uma frase, respondem-se no chat.
- Num assistente ou bot, um pedido de que não se conhecem os argumentos só se recusa: o nome de uma ferramenta não diz a quem escreve nem o quê. O «sim» vale para o pedido com os argumentos, a pasta e as variáveis que o cartão mostrou.
- «Para sempre» é uma lista fechada do que pode ficar, e não do que não pode: uma ferramenta nova pergunta de cada vez até alguém a pôr na lista. De outros servidores só ficam ferramentas de leitura, cada uma pelo seu nome.
- Um pedido de um assistente nunca fica no cartão simples do chat, que não conhece os «nunca»: se o passo não chega ou algo falha, a resposta é não.
- O que corre sozinho mais tarde (ganchos, extensões, tarefas de CI, trabalho marcado para uma hora, outro agente) pergunta de cada vez. Uma pasta com ponto que não seja um resultado conhecido conta como de uma ferramenta: uma ferramenta nova fica protegida sem mexer na lista.
- Um ficheiro novo fora da pasta do assistente continua a não perguntar, salvo nos sítios onde os programas o vão ler sozinhos. Perguntar sempre fechava mais portas, mas punha um cartão em cada conversão, cópia ou download do dia a dia.
- Num browser ligado por fora, carregar numa página que ninguém viu pergunta sempre: ao contrário do browser da app, nada olha para a página antes de o clique acontecer.

## 2026-12-23 — A conversa por voz no telemóvel (VOZ-LIVE)

- As regras, o ouvido, a deteção de fim de frase, as frases, a fila de envio, a escolha da voz e a leitura da resposta são partilhados com a web. A web mantém o seu próprio ecrã a orquestrá-las; o telemóvel usa um motor sem ecrã (`client-runtime/joca/conversaVoz/conversa.ts`). Não se refez a web sobre o motor para não mexer num fluxo já verificado: uma regra de orquestração nova tem de ir aos dois sítios.
- O microfone é um módulo nativo pequeno (`apps/mobile/modules/joca-conversa-audio`) com o cancelamento de eco do sistema. A captura do `expo-audio` não o tem. Sem eco cancelado, o telemóvel não ouve enquanto responde e um toque interrompe.
- Só se grava com o computador que escreve ligado. A app a sair do ecrã (incluindo ecrã bloqueado), uma chamada ou o computador a desligar param a escuta, e o que não seguiu volta à caixa de mensagem.
- Uma app instalada antes do módulo não mostra o botão.
- O `apps/mobile-nitro` fica de fora: não tem a camada do Joca Studio.

## 2026-12-23 — Ver o ecrã na conversa por voz (VOZ-LIVE)

- Uma imagem só segue com uma coisa que a pessoa disse. Mandar sozinha a cada mudança abria um turno do agente por mudança: a imagem do que apareceu entretanto é guardada e vai com a pergunta seguinte.
- Nunca se repete a mesma imagem, salvo quando a pessoa aponta («isto», «aqui») para outro sítio. No máximo 3 imagens por pedido e 6 por minuto.
- As janelas de gestores de palavras-passe são tapadas a preto (Windows e Mac, pela lista de janelas); onde o sistema não diz que janelas há, não sai imagem de ecrã nem de zona. No Linux só se partilham janelas.
- Só na app de computador: num browser não há como tirar os gestores de palavras-passe da imagem.
- Uma correção não leva imagens: em alguns agentes recomeçava o turno.

## 2026-12-23 — A cópia leva os assistentes e repõe-se noutra pasta de dados (CÓPIAS)

- Os ficheiros dos assistentes vão numa secção própria, como `f/<n>` mais um índice. Um nome que o
  formato da cópia recusa (`:` ou `?`, comuns no Mac) não obriga a deixar o ficheiro de fora, e o
  índice só aceita voltar para as pastas que a secção escreve.
- Repor entra todo no arranque seguinte: primeiro os ficheiros, que podem voltar atrás, e a base por
  último. O que cá estava fica em `joca-copias/antes-da-reposicao/`.
- Os caminhos mudam para a pasta de dados de quem repõe: a tabela `assistants` antes de a base
  abrir, os projetos e os chats depois, pelos comandos normais (como `dataDirRepair.ts`).
- Ficam guardadas as últimas cópias **feitas**, pela ordem em que foram feitas e não pela data: um
  relógio errado não apaga as boas.

## 2026-12-23 — Cada máquina assina os seus pedidos ao cofre (COFRE)

**Decisão:** cada máquina tem um par Ed25519 e assina tudo o que pede ao cofre de outra. A impressão da
chave pública é a identidade dela: decide que chave de cópias recebe, em que pasta guarda as cópias e
quem pode mudar o cofre de casa.

**Porquê:** uma ligação entre máquinas só diz que é uma ligação com acesso total e o nome que o outro
lado escolheu. Qualquer máquina ligada podia dizer que era outra, ler as cópias dela ou impor-lhe um cofre.

- **O que se assina:** a operação e os argumentos, a chave da resposta, um número único, o prazo
  (3 minutos), o cofre e a máquina de destino. Um pedido apanhado não serve outra vez, nem noutra
  máquina, nem com a resposta desviada.
- **A chave privada** fica cifrada com a chave do cofre dessa máquina, fora das cópias e da mudança de
  casa. Uma máquina reposta é uma máquina nova: as cópias antigas abrem com a frase.
- **Mudar de casa:** o destino só aceita com uma ordem do dono dada nele (serve para uma mudança e
  dura 10 minutos), ou se já usa esse cofre e a casa atual confirma. Sem resposta, recusa.
- **Cópias recebidas:** cada máquina só escreve e apaga na sua pasta, com limites por máquina e no total,
  porque quem tem ligação pode criar chaves à vontade. Listar e ler fica aberto às máquinas ligadas:
  estão cifradas, e uma máquina reposta, já com outra chave, precisa das cópias da antiga.
- **Dizer «ativa»:** o destino só o diz depois de voltar a ler, do disco, o cofre que pôs em uso e
  confirmar que é o da mudança pedida. Na dúvida cancela, e o cofre fica na origem. Recebe um de cada vez.
- **Versões postas de lado** por uma reposição não vão na mudança nem se apagam: ficam cifradas na
  máquina antiga e o dono é avisado.
- **Só se apaga o cofre que se entregou:** ao arrumar uma mudança, a origem compara a impressão do ficheiro
  com a que entregou. Se for outro, põe-no de lado e avisa. Vale no próprio apagar, para qualquer caminho.
  Uma máquina com uma mudança sua por arrumar não recebe outra.
- **Páginas onde o cofre escreveu:** a regra está só em `cofre/navegador/guarda.ts`, e uma operação do
  browser que não esteja lá é recusada. Numa página fechada não há scripts, imagens, gravações, cópias,
  consola nem rede; os campos leem-se sem valor; do endereço e do título sai só o site; e só servem as
  referências da leitura, porque um seletor livre adivinha o valor aos poucos.
  - Vale por **perfil do browser**, e não por chat: quem partilha o perfil lê o que lá ficou guardado.
  - Uma **janela sem endereço próprio** (`about:blank` e afins) conta como sendo de todos os sites, porque
    herda o de quem a abriu.
  - **O site é o domínio** com os seus subdomínios, porque partilham a sessão: os scripts fecham em todos, e um
    PIN, um código ou um cartão fecham lá também as imagens. IP e portas de `localhost` valem uma a uma. Com
    dados pessoais ou uma palavra-passe, as imagens só fecham no endereço onde se escreveu, senão não se via uma
    loja depois de entrar na conta.
  - Em troca, **uma página de qualquer site que mostre o que o cofre escreveu** não dá imagem, gravação nem
    script enquanto o mostrar. Pergunta-se ao browser no momento, por fora da página e com as molduras.
    O mesmo dado conta nas formas em que um site normal o mostra, conforme o **campo do cofre** (`formas.ts`):
    adivinhar o tipo pelo valor dava formas erradas.
  - Fora do domínio onde se escreveu, um **número com menos de 7 algarismos** só conta escrito inteiro, e um
    ano, um CVC ou uma validade não contam: estão por acaso em muitas páginas, e fechavam-nas sem mostrar nada.
  - No domínio onde se escreveu, um **PDF** ou outro documento de que não se consegue ler o texto não dá
    imagem nem gravação.
  - Na gravação, uma imagem só serve se a página não mudou entre as perguntas antes e depois dela.
  - A **página onde se escreveu** fica fechada enquanto estiver aberta, mesmo depois do prazo.
  - O que **já corria** quando o site fecha pára e deita-se fora, gravações incluídas.
  - Se o agente já correu scripts nesse site, o cofre não escreve sem limpar primeiro o domínio e abrir a
    página de novo: terminar os trabalhadores, que podem viver sem página, e apagar a cache e os service
    workers. A marca fica no disco até à limpeza, e se esta falhar, ou se à hora de escrever houver um
    trabalhador partilhado que a página limpa não criou, o cofre recusa. Um que o próprio site criou, de um
    ficheiro seu e com a cache vazia, não conta: sem isto havia sites onde nunca escrevia. Cookies e `localStorage` são da
    pessoa e não se apagam.
  - Os sites fechados ficam no disco com a hora, sem valores: a página pode durar mais do que o servidor.
    Se essa lista existir e não se ler, todos os sites contam como fechados até ao prazo e o dono é avisado.
  - Uma pessoa a usar o browser não tem limites.
- **Exceção para palavras-passe:** o texto, as imagens e a gravação voltam quando já não houver aberta uma
  página onde a palavra-passe foi escrita. Os **scripts não voltam** nesse domínio até ao prazo: há sempre mais
  um sítio (histórico, resposta do site, cache) onde uma página a pode ter deixado. Sem isto não se podia ver
  uma app depois de entrar. PIN, códigos, cartão e dados pessoais não têm exceção no
  endereço onde se escreveram.
- **Palavras-passe banais em `localhost`** («admin», «test» e poucas mais) não contam como segredo, só em
  endereços do próprio computador e só no tipo palavra-passe. Tratá-las como tal fechava a app em teste.
- **Limites conhecidos:** uma página que transforma o valor (ao contrário, em base64, aos pares de letras) e
  o mostra como texto ainda o dá a ler, tal como um site que o envie, partido, para outro. O botão «copiar»
  de uma página põe o valor na área de transferência: o agente não o cola no browser, mas um comando no
  computador pode lê-lo. Uma página que desenhe o valor numa imagem dá-o a ver depois de entrar. Uma página
  que execute código guardado em `localStorage` ou IndexedDB pode correr o que um script do agente lá deixou:
  fechá-lo obrigava a apagar dados da pessoa nesse site. Um cookie vale para todas as portas do mesmo
  endereço, por isso um site que lá guarde a palavra-passe mostra-a às outras. Num site sem relação, uma
  palavra-passe que só esteja num campo com pontos ainda se lê por script, e um script lê um valor que o site
  já tenha a partir de uma página que não o mostra. Uma fotografia pode apanhar um valor à vista menos tempo
  do que ela demora. Depois de um reinício a app já não
  sabe o que escreveu: os sites fechados continuam fechados, mas os outros deixam de poder ser verificados.

## 2026-12-22 — Recuperação, cópias e mudança do cofre (COFRE)

**Decisão:** o cofre deixa de depender de um só computador. Uma frase de 12 palavras abre as cópias
noutra máquina, as cópias saem todos os dias sempre cifradas e o cofre muda de casa inteiro.

- **Frase:** BIP39 (128 bits, lista em português ou inglês), mostrada uma vez e nunca guardada. Passa
  por scrypt (N=2^17, r=8, p=1, cerca de 128 MB por tentativa) e abre, com AES-256-GCM, a chave das
  cópias, que vive dentro do cofre. Cada máquina recebe só a sua derivação (HKDF-SHA-256). Primitivas
  do `node:crypto`, nada escrito em casa. Uma frase nova não reabre nem estraga as cópias antigas.
- **Ficheiro `.jocacopia`:** cabeçalho em claro sem dados pessoais, blocos cifrados e manifesto por
  secções. Cada área junta a sua com `registarSeccao` (`apps/server/src/joca/copias/seccoes.ts`).
- **Repor:** verifica tudo antes de escrever. O cofre, as conversas e os assistentes entram juntos no
  arranque seguinte, porque a base está aberta: uma só marca vale pelos três, e até lá nada em uso muda e
  pode desistir-se. As sessões e ligações de uma máquina nunca saem dela.
- **Estado em ficheiros, não na base de dados:** repor as conversas troca a base, e o estado da cópia e
  da mudança tem de sobreviver a isso. Por isso as migrações reservadas 186 e 187 ficam por usar.
- **Mudar de casa:** a origem congela, envia selado, confirma o resumo e só apaga depois de o destino
  dizer que assumiu. Depois de pedida a ativação quem decide é o destino.

**Limites conhecidos:** numa máquina sem a app de computador (um servidor), a chave do cofre fica num
ficheiro só do utilizador da conta: quem lê os ficheiros dessa conta abre o cofre. Uma máquina ligada
com acesso total já podia pedir palavras-passe ao cofre e pode agora pedir também códigos e PINs. Das
chaves das cópias só recebe a sua, e nunca a das cópias da casa do cofre.

## 2026-12-21 — Registo de uso local (USO)

**Decisão:** o Joca Studio guarda, em cada máquina, que ferramentas e partes da interface se usam,
para decidir com dados o que cortar e o que reescrever (passo 1 da `docs/joca/VISAO-2026-12.md`).

**Desenho (o menor que serve):**

- **Ferramentas do `/mcp`:** um embrulho em `withToolSpans` (`apps/server/src/mcp/McpHttpServer.ts`),
  por onde passam todas as ferramentas do Studio e as de imagem, grava uma linha por chamada:
  nome, origem (`agente`, `subagente`, `rotina`, `cliente`), fornecedor, id do chat, ok/erro
  (só a etiqueta do erro) e duração. Chamadas recusadas pelas regras do JOCA contam como erro
  `isError`.
- **Interface:** a web observa as rotas (pelo modelo, `/_chat/settings/general`, nunca os ids), os
  painéis à direita que aparecem (browser, ficheiros, terminal, PRs…) e a conversa por voz, e
  manda-os em lote de 30 em 30 s ao servidor **deste** computador (`joca.usageRecord`). O
  contrato só aceita nomes de partes (`rota:`, `painel:`, `joca:` com caracteres fixos).
- **Onde:** `<stateDir>/joca-uso/AAAA-MM.jsonl` (um ficheiro por mês, pasta 0700) e
  `ferramentas.json` (as ferramentas que o servidor oferece, para saber as nunca usadas).
  Nada sai da máquina; não há argumentos, mensagens, URLs, caminhos nem textos de erro.
- **Resumo:** `node apps/server/src/joca/uso/cli.ts [--dias 14] [--pasta <stateDir>] [--html <ficheiro>]`
  mostra as mais usadas (com quem e com que fornecedor), as com mais erros e as nunca usadas.

**Fora, de propósito:** página nas Definições (o comando chega para duas semanas de recolha),
telemóvel (o dono usa sobretudo o computador; entra se os dados o pedirem), atalhos de teclado e
paleta de comandos, ligação chat → projeto no resumo (o id do chat fica gravado e resolve-se
depois se for preciso).

## 2026-12-21 — Visão do produto

Assistentes com secretária própria em vez de bots por cargo; presets de chat; canal
Telegram/WhatsApp; browser com cofre e cartões; separação gradual do T3 sem reescrever tudo em
Rust. Documento completo: [`docs/joca/VISAO-2026-12.md`](joca/VISAO-2026-12.md).

## 2026-12-23 — O que um «sim» por voz aprova (VOZ-LIVE)

**Decisão:** uma lista fechada, cumprida pelo servidor
(`apps/server/src/joca/permissoes/porVoz.ts`), e só «desta vez»: `npm`, `pnpm` ou `yarn publish`
(sem nome: `npm publish dist` é um pacote do registo, não a pasta) e `netlify deploy`, num único comando, do terminal ou
pedido por outro fornecedor, na pasta do chat, sem nada à frente, só com letras sem acentos,
algarismos, espaços e `. , : @ - _ /`, e lido em voz alta tal como está escrito. Tudo o resto
confirma-se no ecrã. Um «sim» por voz não guarda contactos, só o «não» e o «pára» fecham a frase
antes da pausa, e um pedido cuja leitura foi parada não conta como ouvido.

**Porquê:** duas leituras de segurança mostraram «sim» a aprovar coisas que a voz não tinha dito: a
última parte de um comando em cadeia, comandos de outras ferramentas, apagar noutra máquina por
`ssh` anunciado como publicar. «Tudo menos» fica sempre atrás da ferramenta seguinte. Pela mesma
razão, o que um `ssh` apaga lá (e `npm unpublish`) passa a pedir como «apagar», também no ecrã.

**Consequência:** ficaram fora da lista, porque outra regra já os impedia e alargá-la não vale o
risco: `git push` e `gh` (o cartão traz a frase da regra do GitHub, nunca o comando),
`vercel deploy` (é uma antevisão, escolhida no ecrã) e qualquer opção `--` (a voz não lê código).
Email e mensagens pelo terminal nunca passam por voz.

**Limite:** a app não distingue vozes. Um «sim» limpo de outra pessoa ou da televisão, logo a
seguir à leitura, conta. O servidor guarda em memória o que pode ser aprovado por voz; depois de
reiniciar, os pedidos abertos respondem-se no ecrã. A resposta por voz tem um método próprio
(`joca.permissionDecideByVoice`): um servidor antigo recusa-o em vez de o aprovar sem olhar.

## 2026-12-24 — A versão nova é a 1.1.0, com um repositório público novo

**Decisão:** a versão que sai da separação é a **1.1.0**. Publica-se onde as apps de hoje procuram
versões, para entrar pela atualização normal; a partir dela, a app procura versões no repositório
público novo do projeto, sem chave. O código entra nesse repositório num commit inicial sem histórico,
depois de uma procura de segredos e de dados pessoais. O nome do projeto e das pastas de dados não
muda.

**Porquê:** um número abaixo do instalado (chegou a pensar-se em 0.0.1) é recusado pelo atualizador,
e um repositório privado não deixa ler versões sem uma chave dentro da app.

## 2026-12-24 — Saem o site de marketing e a segunda app móvel

`apps/marketing` e `apps/mobile-nitro` eram do T3 e a app não os usava. Há uma só app móvel,
`apps/mobile`.

## 2026-12-24 — Só se aprova o que se viu por inteiro (PERMISSÕES)

**Decisão:** um pedido com partes tapadas ou cortadas só se aprova depois de aparecer inteiro no
aparelho que responde. O servidor marca o pedido, entrega o texto inteiro a pedido e dá com ele uma
prova que só serve para esse pedido e esse aparelho. O cartão só conta como inteiro quando diz cada
valor da chamada; senão mostra tudo e pede a prova, seja qual for a ferramenta. O registo, a base e os avisos recebem o texto
original e cada um tapa-o antes de o guardar, com o mesmo limpador (`reg/segredos.ts`).

**Avisos e voz:** de um aviso do sistema, do telemóvel, do sino ou por voz só se aprova «só desta
vez», e só um pedido que lá caiba inteiro e sem sinais que não se desenham; o resto recusa-se dali
ou abre a app. «Para sempre» dá-se no chat: o servidor recusa-o nessas portas, venha de onde vier, e
um «sim» dado por elas não deixa nada guardado.

**Nunca «para sempre»:** o que corre sozinho mais tarde (`.zshrc`, ganchos do Git, definições dos
agentes, `/etc`, `crontab`, ferramentas dos chats) e as pastas do sistema ou um disco inteiro. Um
«para sempre» antigo deixa de as cobrir. «Travar tudo» e repor uma cópia gastam os «sim» por usar.

**A própria app no browser:** quem conduz a página do Joca Studio carrega no «Aprovar» dela. Um
assistente ou bot com o browser autorizado volta a perguntar de cada vez que lá vai, e o controlo do
computador recusa a janela.

**Porquê:** nenhuma regra de tapar palavras-passe acerta sempre. Um cartão que tapa sem dizer deixa
aprovar o que ninguém leu; um que mostra tudo sempre deixa a palavra-passe à vista e nos avisos.

**Consequência:** os pedidos normais continuam com um toque. O texto inteiro fica num ficheiro só do
dono da máquina e sai quando o pedido é respondido, o aviso fecha ou passa a validade do próprio
pedido (um pedido de um chat não tem prazo). As provas vivem em memória: depois de o servidor
reiniciar, carrega-se outra vez em «Mostrar tudo». Uma app antiga não aprova estes pedidos.

## 2026-12-24 — O que remover um computador só avisa, e não corta

**Decisão:** duas situações ficam como estão e só valem um aviso, ou nem isso:

- **Um computador que se faz passar por outro que a app conhece, sem ligação aqui**, não aparece no
  aviso. Exige um programa alterado nesse computador, que já tinha acesso total quando o fez. Avisar de
  todas as ligações feitas depois da dele acusava computadores honestos em cada remoção.
- **A cadeia de avisos pára numa ligação antiga que não diz de que computador é.** A própria ligação
  é avisada; o que entrou por ela não. Só acontece com ligações feitas antes de os computadores dizerem
  quem são, e refazer a ligação resolve.

**Porquê:** o corte é automático só onde há certeza. Um código por gastar que um computador ligado
pediu aparece sempre na lista de acessos, também o de uma app, para poder ser cortado.

## 2026-12-24 — A conferência do Cua Driver não protege de quem já mexe nos ficheiros da conta

**Limite:** a app confere os guiões de instalação do Cua Driver ao descarregá-los e grava-os numa pasta
temporária. Um guião trocado no disco entre a conferência e a corrida ainda corre
(`apps/server/src/joca/computador/CuaDriver.ts`).

**Porquê fica assim:** a pasta é temporária e tem um nome ao acaso, e quem consegue escrever lá já corre
programas na conta da pessoa.
