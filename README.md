# Joca Studio

[Read in English](README.en.md)

O Joca Studio é uma aplicação para trabalhar com agentes de IA no teu próprio computador. Falas com eles por texto ou por voz, eles trabalham nas tuas pastas e nas tuas contas, e perguntam antes de fazer o que não se desfaz.

> **Versão beta.** A app pode ter erros. Se encontrares algum, [diz-nos](https://github.com/MirrasPT/Joca-Studio/issues).

![Um chat ao lado das alterações que fez num ficheiro](docs/imagens/chat-e-alteracoes.png)

_As imagens usam dados de exemplo._

## Índice

- [Para quem é](#para-quem-é)
- [O que podes fazer](#o-que-podes-fazer)
- [Requisitos](#requisitos)
- [Instalar](#instalar)
- [Primeiros passos](#primeiros-passos)
- [Atualizar](#atualizar)
- [Segurança e privacidade](#segurança-e-privacidade)
- [Correr e compilar a partir do código](#correr-e-compilar-a-partir-do-código)
- [Problemas comuns](#problemas-comuns)
- [Reportar um erro](#reportar-um-erro)
- [Licença](#licença)

## Para quem é

Para quem já usa o Claude, o Codex ou outro agente de IA e quer:

- ter as conversas e os projetos num só sítio, em vez de espalhados por terminais e separadores;
- deixar trabalho a andar e ser chamado só quando é preciso decidir;
- ter assistentes com uma tarefa certa, que se lembram do que fizeram;
- chegar ao mesmo trabalho a partir de outro computador ou do telemóvel;
- guardar palavras-passe e chaves num sítio que os agentes usam sem as verem.

A app não vende inteligência artificial. Usa as contas e os planos que já tens nesses serviços. Basta um computador: não precisas de servidor nem de nada ligado 24 horas.

Está disponível em português de Portugal e em inglês.

## O que podes fazer

### Chats e projetos

Um **projeto** é uma pasta do teu computador. Um **chat** é uma conversa com um agente sobre esse projeto, ou sobre o que quiseres.

- Escolhes o agente e o modelo de cada chat, e podes mudar a meio da conversa.
- Vês o que cada resposta mudou nos ficheiros.
- A conversa mostra imagens, vídeo, som, páginas interativas e pré-visualizações de documentos.
- Tens terminal, browser e explorador de ficheiros dentro da app.
- **Profissionalizar** transforma um pedido dito à tua maneira num pedido técnico claro, e mostra-te os termos. As tuas palavras ficam guardadas, e se a tradução demorar ou falhar segue o que escreveste.
- Um chat pode lançar **bots**: chats pequenos que tratam de uma parte do trabalho. Ficam dentro do chat que os lançou, e podes passar um a chat principal.

Funciona com Claude Code, Codex, Antigravity, Cursor, Grok Build, OpenCode, Pi, Kiro, Muse Code, fx e agentes compatíveis com ACP (protocolo de agentes).

### Assistentes

Um **assistente** é criado por ti, com nome, imagem, voz e tarefa. Serve para trabalho que não acaba, como tratar da tua semana ou juntar o que vale a pena ler sobre um assunto.

- Cada um tem uma conversa permanente, uma pasta de trabalho, memória própria e as suas instruções.
- Podes dar-lhe skills (folhas de instruções) e escolher o modelo.
- Lê, cria e edita ficheiros na pasta de trabalho, e lança bots para as tarefas maiores.
- A app começa sem nenhum. O guia de arranque propõe dois exemplos, ou escreves o teu.

![A página de um assistente, com o nome, a imagem e as instruções](docs/imagens/assistente.png)

### Voz

- **Ditado:** gravas a mensagem e a transcrição é feita no teu computador. Podes gravar a seguinte sem esperar pela anterior.
- **Ditar em qualquer programa:** com Ctrl+Espaço (podes mudar as teclas) falas, e o texto é colado onde estavas a escrever. Se não der para colar, fica copiado.
- **Conversa por voz:** falas e ouves sem usar as mãos, com a voz do computador, sem internet depois de descarregada.

### Mostrar o ecrã

Gravas o ecrã enquanto explicas. A app junta cada frase à imagem do momento em que apontaste, e entrega tudo ao chat depois de tu enviares. Nada se envia sozinho.

Se tiveres o Gemini ligado, ele ajuda a escolher os momentos, e para isso o vídeo vai para a Google. Ver [Segurança e privacidade](#segurança-e-privacidade).

### Rotinas e alarmes

Pertencem a um assistente. Uma **rotina** repete-se; um **alarme** toca uma vez.

- Podem escrever no chat do assistente, ou pôr um bot a trabalhar e entregar só o resultado.
- Se o computador estiver desligado à hora marcada, não correm às escondidas: perguntam «Correr agora?» quando voltares.
- Fechar a janela não interrompe o trabalho. A app fica junto ao relógio. Em **Fechar a janela** podes escolher **Fechar tudo**.

### Controlo do teu computador

Um agente pode usar programas do teu computador, por trás das janelas ou contigo no mesmo ecrã. Fora do **Acesso total**, cada programa pede autorização na primeira vez. Os gestores de palavras-passe ficam sempre fechados aos agentes, e há um botão **Parar** com um atalho (Ctrl+Alt+Shift+Esc). Usa o Cua Driver, um programa à parte que a app instala.

### Computador dos assistentes

Um computador Linux à parte, dentro da tua máquina, onde cada assistente tem o seu ecrã e o seu browser. Podes ver os ecrãs, assumir o rato e o teclado e devolvê-los. Os assistentes só veem as pastas que partilhares.

### Permissões

Quem decide se um agente te pergunta é o modo de cada chat, e mais nada: **Supervisionado**, **Aceitar edições automaticamente**, **Automático** ou **Acesso total**. Vale também para os assistentes, os bots e as rotinas. **Em «Acesso total» trabalham sem perguntar, também para publicar e apagar.** Os assistentes e as rotinas começam em «Acesso total»; muda o modo no seletor se queres ser consultado. Há um botão **Travar tudo** que trava os assistentes, os bots deles e as rotinas (os teus chats continuam), e uma lista do que cada um fez sozinho.

As permissões têm limites que convém leres em [Segurança e privacidade](#segurança-e-privacidade).

### Cofre

Guarda palavras-passe, códigos de dois passos, PINs, chaves de API, dados pessoais e cartões.

- Os assistentes preenchem-nos no browser da app, só nos sites que escolheres, sem verem o valor.
- Importas o que já tens do browser ou de outro gestor.
- O cofre vive numa máquina só, à tua escolha. As outras consultam-no por uma ligação cifrada. Se essa máquina estiver desligada, não há palavras-passe até voltar.

### Cópias de segurança

Depois de escolheres o destino e criares a frase de recuperação, a app faz uma cópia por dia, cifrada, para uma pasta (outro disco, uma pasta do Google Drive) ou para outra máquina tua. Leva o cofre, as conversas e os assistentes. **Não leva os ficheiros dos teus projetos**: guarda-os no GitHub ou noutro sítio.

Só se abre com a **frase de recuperação**, de 12 palavras, criada na app de computador. Sem ela, ninguém a abre. Guarda-a em papel.

Como com qualquer cópia, experimenta repô-la uma vez antes de precisares dela.

### Várias máquinas

Podes ligar outros computadores ou um servidor Linux (instalado a partir do código) e ver os chats de todos no mesmo sítio. Ligam-se por um código de uso único, pela rede de casa, por Tailscale (rede privada) ou por SSH. Para chegares de fora de casa, segue **Máquinas e telemóvel → Fora de casa → Ver os passos**.

### Telemóvel

A app de Android mostra os chats e os assistentes das tuas máquinas, deixa-te responder, aprovar pedidos e gravar mensagens. O trabalho corre no computador, por isso ele tem de estar ligado.

Os avisos com a app fechada precisam de uma configuração à parte. Sem ela, chegam com a app aberta.

### Memória, skills, ligações e gasto

- **Memória:** a app guarda o que os agentes devem saber sobre ti, sobre cada projeto e o que cada assistente apontou. Vês, corriges e apagas. Para palavras-passe e chaves usa o cofre, não a memória.
- **Skills:** uma página para ligar, desligar e juntar skills, de um link ou de uma pasta.
- **GitHub:** ligas a conta e os agentes guardam e enviam o trabalho. Pedem-te antes de mexer no ramo principal, publicar ou apagar.
- **Outros serviços:** juntas com um clique servidores MCP (ferramentas para agentes) e contas Google.
- **Quanto gasta:** vês para onde foi o uso, escolhes um modelo rápido para as tarefas pequenas, defines um teto mensal para o que se paga à parte e há um travão para rotinas.

## Requisitos

|                                   |                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| Computador                        | Windows (x64), Mac com chip Apple, ou Linux x64 (Ubuntu 24.04 ou mais recente)                   |
| Telemóvel (opcional)              | Android (arm64)                                                                                  |
| Obrigatório                       | Pelo menos um agente de IA instalado e com sessão iniciada, por exemplo o Claude Code ou o Codex |
| Para o computador dos assistentes | Windows com WSL 2, ou Linux; 4,5 GB de memória livre para abrir um ecrã                          |
| Opcional                          | Conta do GitHub, Tailscale, chave do Gemini                                                      |

O que gastas nesses serviços de IA é cobrado por eles, segundo o teu plano.

## Instalar

Descarrega o instalador na [página de versões](https://github.com/MirrasPT/Joca-Studio/releases) deste repositório.

A app não está assinada pela Apple nem pela Microsoft, por isso o sistema avisa que não a conhece. Instala-a só a partir deste repositório.

### Windows

1. Abre o ficheiro `Joca-Studio-<versão>-win-x64.exe`.
2. Se aparecer o aviso do SmartScreen, carrega em **Mais informações** e em **Executar mesmo assim**.

### Mac

1. Abre o ficheiro `Joca-Studio-<versão>-mac-arm64.dmg` e arrasta o **Joca Studio** para as Aplicações.
2. Abre a app. Se o Mac recusar, vai a **Definições do Sistema → Privacidade e segurança** e carrega em **Abrir mesmo assim**.
3. Se mesmo assim não abrir, corre no Terminal:

   ```sh
   xattr -dr com.apple.quarantine "/Applications/Joca Studio.app"
   codesign --force --deep --sign - "/Applications/Joca Studio.app"
   ```

Estes dois comandos tiram o bloqueio do sistema à app. Usa-os só com o ficheiro que descarregaste daqui.

### Linux

- Ubuntu ou Debian: `sudo apt install ./Joca-Studio-<versão>-linux-amd64.deb`
- Outras distribuições: `chmod +x Joca-Studio-x86_64.AppImage` e abre o ficheiro.

### Android

Descarrega `Joca-Studio-<versão>-android-arm64.apk` no telemóvel e abre-o. O Android pede para autorizares **Instalar apps desconhecidas**.

## Primeiros passos

Na primeira vez abre um guia curto. Podes saltar qualquer passo e voltar a ele em **Definições → Geral**.

![O primeiro passo do guia de arranque](docs/imagens/primeiro-arranque.png)

1. **Conhecer a app:** o que são assistentes, chats e bots.
2. **Ligar a inteligência:** a app procura os agentes que já tens. É o único passo sem o qual nada responde.
3. **Ligar as contas** que quiseres.
4. **Juntar ferramentas.**
5. **Criar o cofre** e guardar a frase de recuperação.
6. **Trazer projetos**, escolhendo pastas que já tens.
7. **Criar o primeiro assistente.**
8. **Experimentar.**

Se vens de outro computador e tens uma cópia de segurança, carrega em **Já tenho uma cópia**.

Para ligar o telemóvel:

1. No computador, abre **Definições → Máquinas e telemóvel → Partilha e acesso**.
2. Liga o **Acesso à rede**.
3. Em **Clientes autorizados**, escolhe **Criar ligação**.
4. No telemóvel, na mesma rede Wi-Fi, carrega em **Ligar ao meu computador** e lê o código.

O endereço e o código de ligação valem como uma palavra-passe. Não os partilhes.

## Atualizar

- **Windows e Mac:** a app procura versões novas sozinha, descarrega-as e mostra **Atualizar e reiniciar**. Antes de instalar, copia os teus dados para a pasta `.joca-studio-copias`, na tua pasta pessoal.
- **Linux:** também se atualiza pela app. O `.deb` pede a tua palavra-passe.
- **Android:** a app pergunta se queres atualizar. Confirma o pacote antes de o entregar ao Android.

As versões novas saem neste repositório. Uma atualização da base de dados não se desfaz: para voltares a uma versão anterior precisas também dos dados dessa altura.

## Segurança e privacidade

### O que fica na tua máquina

- Os teus dados (projetos, chats, definições, chaves dos serviços) vivem em `.joca-studio`, na tua pasta pessoal.
- O cofre é cifrado (AES-256-GCM). Na app de computador, a chave é protegida pelo cofre de chaves do sistema. Num servidor sem ecrã, a chave é um ficheiro que só a tua conta lê: quem tiver acesso aos ficheiros dessa conta consegue abri-lo.
- A transcrição do ditado no computador e a voz do computador não mandam som para fora.
- A telemetria (dados de utilização) vem desligada.

### O que sai, e para onde

| O quê                                                                                                                          | Para onde                                                           | Quando                                           |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------ |
| Mensagens, ficheiros e imagens que o agente lê                                                                                 | O serviço de IA que escolheste (Anthropic, OpenAI, Google ou outro) | Em cada pedido                                   |
| Texto a traduzir ou a limpar, e prints da janela se os ligares                                                                 | O serviço do modelo que escolheste para isso                        | No tradutor e na limpeza do ditado               |
| Vídeo sem som, texto do que disseste, cliques, nome do programa e da janela                                                    | Google                                                              | Na gravação de ecrã, com o Gemini ligado         |
| Áudio                                                                                                                          | O serviço de voz que escolheres                                     | Só se escolheres um serviço de voz pela internet |
| Código dos teus projetos                                                                                                       | GitHub                                                              | Quando ligas a conta e há trabalho para enviar   |
| Pedidos de download (modelos de voz, peças para ligar ao Claude e à Cursor, Cua Driver, sistema do computador dos assistentes) | Hugging Face, npm, GitHub e Alpine Linux                            | Na primeira vez que usas essas funções           |
| Procura de versões novas                                                                                                       | GitHub                                                              | Ao abrir a app e de poucas em poucas horas       |
| O que pedires a outros serviços (email, calendário, servidores MCP)                                                            | Os serviços que ligares                                             | Quando um agente os usa                          |
| Avisos com a app fechada, se os configurares                                                                                   | Google                                                              | Quando há um aviso                               |

Para a gravação de ecrã ficar toda no computador onde corre o chat, escolhe **Sempre no computador**.

Quem transcreve o áudio do telemóvel é uma das tuas máquinas.

### O que a app faz para te proteger

- Em **Supervisionado**, o agente pergunta-te antes de correr comandos e de mudar ficheiros.
- O cofre pergunta sempre, em qualquer modo: para preencher uma palavra-passe guardada e para pagar com um cartão guardado.
- O texto que vem de fora (um email, uma página, um ficheiro) pode informar, mas não dá autorizações.
- Pagar com um cartão do cofre aprova-se compra a compra, e exige Windows Hello ou Touch ID.
- Um login só é preenchido no site a que pertence.

### Limites que deves conhecer

- Em **Acesso total**, nada trava um comando que apague ficheiros ou envie código para um repositório público. Só o cofre continua a perguntar.
- Nos outros modos, quem decide o que pergunta é o programa do agente (Claude, Codex, Gemini), e cada um tem as suas regras.
- As rotinas fazem o que as instruções delas dizem. Escreve nelas o que não podem fazer.

Nenhum agente é infalível. Não lhe dês acesso ao que não podes perder.

## Correr e compilar a partir do código

### Preparar

Instala o [Vite+](https://viteplus.dev/guide/) (comando `vp`), que usa a versão de Node e o pnpm fixados no projeto. No Windows, liga os caminhos longos ao copiar o repositório:

```sh
git clone -c core.longpaths=true https://github.com/MirrasPT/Joca-Studio.git
cd Joca-Studio
vp i
```

Conta com cerca de 12 GB livres em disco. Num PC Windows, `vp i` demorou 11 minutos e compilar o instalador outros 10.

### Correr em modo de desenvolvimento

```sh
vp run dev --home-dir ../joca-dados           # servidor e interface web
vp run dev:desktop --home-dir ../joca-dados   # app de computador
```

Corre um de cada vez. A pasta a seguir a `--home-dir` guarda os dados destes testes, à parte da app instalada.

O `vp run dev` escreve muitas linhas. Procura a que começa por `pairingUrl` e abre esse endereço, que leva o código. O endereço sem código não entra. No primeiro arranque compila uma peça em Rust, o que demora uns minutos.

### Compilar os instaladores

```sh
vp run dist:desktop:win:x64      # Windows
vp run dist:desktop:dmg:arm64    # Mac
vp run dist:desktop:linux        # Linux (AppImage)
```

Os ficheiros saem em `release/`, sem assinatura.

- **Windows:** precisas de Rust, Python 3 e das Build Tools do Visual Studio (desenvolvimento de desktop com C++, Windows SDK e bibliotecas Spectre).
- **Linux:** compila em Linux, com Rust, ferramentas de C/C++, `libsecret`, `pkg-config`, ImageMagick e as bibliotecas do Electron.

Os pormenores estão em `docs/operations/00_development.md`.

### Antes de enviar uma alteração

```sh
vp run check:changed
vp test run <ficheiros>
```

### Estrutura das pastas

| Pasta                     | O que tem                                               |
| ------------------------- | ------------------------------------------------------- |
| `apps/server`             | O servidor: agentes, chats, assistentes, cofre, rotinas |
| `apps/web`                | A interface                                             |
| `apps/desktop`            | A app de computador (Electron)                          |
| `apps/mobile`             | A app de telemóvel (React Native)                       |
| `packages/contracts`      | O que o servidor e as interfaces dizem uns aos outros   |
| `packages/client-runtime` | Lógica partilhada entre web e telemóvel                 |
| `packages/shared`         | Utilitários partilhados                                 |
| `joca/`                   | Marca, traduções e guiões de publicação                 |
| `docs/`                   | Documentação                                            |

O código de cada função está numa pasta `joca/<área>` dentro de cada app.

## Problemas comuns

**Nada responde nos chats.** Não há nenhum agente ligado. Vai a **Definições → Inteligência** e confirma que o agente está instalado e com sessão iniciada.

**O Windows ou o Mac não deixam abrir a app.** Ver [Instalar](#instalar).

**O telemóvel não liga.** Confirma que o computador está ligado, que o **Acesso à rede** está ativo e que os dois estão na mesma rede. No Windows, autoriza a app na firewall. Fora de casa precisas do Tailscale nos dois.

**Não recebo avisos no telemóvel com a app fechada.** Precisam de uma configuração à parte. Com a app aberta chegam sempre que estiver ligada ao computador.

**As palavras-passe não aparecem.** A máquina onde vive o cofre está desligada ou sem ligação.

**O atalho do ditado não funciona.** Outro programa pode estar a usar essas teclas. Escolhe outras nas definições.

**A transcrição sai em inglês.** Em **Definições → Voz e ecrã**, escolhe um modelo que perceba português. O proposto tem cerca de 500 MB.

**Uma atualização correu mal no Windows.** Fecha a app. Os dados de antes estão em `.joca-studio-copias`, na tua pasta pessoal, e o ficheiro `atualizacoes.log`, na mesma pasta, diz o que aconteceu.

## Reportar um erro

1. Na app, vai a **Definições → Geral** e carrega em **Dizer que algo falhou**. No telemóvel, está em **Definições → Avançado**.
2. Lê o relatório e tira o que não quiseres mostrar. O texto dos chats, as palavras-passe e as chaves não entram. Nada é enviado sozinho.
3. Guarda o ficheiro e abre uma **issue** neste repositório, com o que fizeste, o que esperavas e o que aconteceu.

As issues são públicas. Não coloques palavras-passe, chaves nem dados de outras pessoas. Para uma falha de segurança, não descrevas como a explorar numa issue pública: usa o aviso privado de segurança do GitHub, se o repositório o tiver ligado.

## Licença

Código sob [licença MIT](LICENSE).

O Joca Studio nasceu do [T3 Code](https://github.com/pingdotgg/t3code), de T3 Tools Inc., também sob licença MIT.
