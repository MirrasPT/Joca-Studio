# Atualizar o Joca Studio no Mac sem perder dados

## Onde vivem os dados

Nada do que o dono cria fica dentro da app em `/Applications`:

| O quê                                                                | Onde                                                                          |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Projetos, chats, mensagens, definições, chaves dos fornecedores      | `~/.joca-studio/userdata/` (`statev2.sqlite`, `settings.json`, `secrets/`, …) |
| Rotinas, memória, skills e assistentes                               | `~/.joca-studio/` em `joca/`, `memoria/`, `skills/` e `assistentes/`          |
| Armazenamento do browser interno (preferências do lado da interface) | `~/Library/Application Support/t3code-v2/`                                    |
| Worktrees que o Studio cria nos projetos                             | `~/.joca-studio/worktrees/`                                                   |
| Desenvolvimento (`pnpm dev`)                                         | `~/.joca-studio-dev/` — separado dos dados da app, nunca os toca              |

Trocar a app não mexe em nenhuma destas pastas. A base de dados só avança: quando uma versão nova
traz migrações (do T3 ou nossas), a app aplica-as ao arrancar e não as desfaz.

## Atualizar

No clone do repositório (no `main` já com o que se quer instalar):

```sh
joca/scripts/atualizar-mac.sh               # build do .dmg + instalar (~2 min)
joca/scripts/atualizar-mac.sh --sem-build   # instala o .dmg que já está em release/
```

O script, por esta ordem: faz o build; pede à app para fechar (nunca a mata; se não fechar em 60 s
desiste sem mexer em nada); copia os dados para `~/.joca-studio-copias/<data>_v<versão>/` (SQLite
com `.backup` e `integrity_check`, sem registos nem modelos de voz, ~6 MB); guarda a app anterior em
`~/.joca-studio-copias/app-anterior/`; instala; assina ad-hoc (`codesign --sign -`, o build sai só
com a assinatura do linker); regista a app no LaunchServices; abre-a. Fica uma linha em
`~/.joca-studio-copias/registo.tsv` com a versão e o commit. Guarda as 10 cópias mais recentes.

## Voltar atrás

```sh
joca/scripts/atualizar-mac.sh --voltar
```

Repõe a app anterior **e** os dados da cópia feita quando ela foi substituída (as migrações não se
desfazem, por isso a app velha precisa dos dados velhos). Antes de repor, copia o estado atual para
`…_antes-de-voltar`, para nada se perder. Uma cópia feita antes da 1.1.0 não traz as rotinas, a memória, as
skills nem os assistentes: nesse caso ficam os de agora.

Cópia só dos dados, sem instalar: `joca/scripts/atualizar-mac.sh --so-copia`.

## Regras

- Uma versão nova do T3 entra pelo ramo `upstream` (merge, nunca rebase) e passa nos gates antes de
  se instalar; ver «Estrutura e rotina» na memória do projeto.
- Não instalar o T3 original nesta máquina: usaria a mesma pasta do browser interno
  (`t3code-v2`).
- Testado em casa falsa a 2026-11-16 (cópia, instalar, voltar com marca na base de dados).

## Atualizar pela app (versões publicadas)

As 4 apps procuram versões só em `MirrasPT/Joca-Studio` (repo público, com o código e os instaladores),
na release marcada como «latest», e nunca nas releases do T3. Um rascunho é invisível para todas. O
endereço está escrito num só sítio: `packages/shared/src/jocaVersoes.ts`.

### Passar da 1.0.30 à 1.1.0

A passagem ainda é feita pela app antiga, que não copia as rotinas. **Antes de atualizar, guardar à mão
também a pasta `joca`** (`~/.joca-studio/joca`; no Windows, `%USERPROFILE%\.joca-studio\joca`).
No Linux a app antiga não copia nada: guardar também a `userdata`, ao lado dessa.
Atualizar todos os aparelhos no mesmo dia, telemóvel incluído: é de esperar que uma app 1.0.30 ligada a
um servidor 1.1.0 não consiga responder a um aviso, nem recusá-lo (ainda por confirmar no ensaio).

### Computador (Windows, Mac e Linux)

A app procura 15 s depois de abrir e de 4 em 4 h (ou em Definições › Acerca › **Procurar**) e, se houver
versão nova, **descarrega-a sozinha** em fundo. Quando está pronta aparece o aviso «A versão X está
pronta» com **Atualizar e reiniciar**: um clique instala e abre a versão nova, sem mais perguntas. A
cápsula da barra e o Acerca continuam a servir. `T3CODE_DISABLE_AUTO_UPDATE` desliga as atualizações.

- **Windows:** o electron-updater do T3 (NSIS, provider github) com o `latest.yml` da release; confere o
  sha512 do `latest.yml` em cada descarga. Sem assinatura, o build põe `verifyUpdateCodeSignature: false`.
  **Antes de instalar copia os dados** para
  `C:\Users\<utilizador>\.joca-studio-copias\<AAAA-MM-DD_HHMMSS>_v<versão instalada>\`: `userdata\` (os
  dados do Studio, `%USERPROFILE%\.joca-studio\userdata\`, sem registos nem modelos de voz; cada
  `.sqlite` com `VACUUM INTO` e `integrity_check`), `electron\` (a pasta userData, `%APPDATA%\t3code-v2\`,
  sem as caches; um ficheiro bloqueado pelo Chromium salta-se e fica registado), `joca\`, `memoria\`,
  `skills\` e `assistentes\` (rotinas, memória, skills e assistentes, de `%USERPROFILE%\.joca-studio\`) e
  `copia-ok.json`, escrito no fim. Guarda as **3 cópias** completas mais recentes. Nas quatro pastas da
  casa, um ficheiro aberto por outro programa tenta-se de novo durante uns segundos; se não o largar, a
  cópia recusa e o erro diz qual é. Se a cópia dos dados falhar (ou passar de 10 min), **não instala**: a
  app volta ao normal e mostra o erro.
- **Mac:** atualizador nosso (`apps/desktop/src/joca/atualizacoes/`), porque a assinatura ad-hoc não
  passa no Squirrel.Mac. Descarrega o zip para uma pasta temporária e confere o sha256 e a versão; ao
  instalar, um ajudante espera que a app feche e faz o mesmo que o `atualizar-mac.sh` (cópia dos dados,
  app anterior em `~/.joca-studio-copias/app-anterior/`, assinatura ad-hoc, LaunchServices) no caminho
  de onde a app corre. Se a app não fechar em 60 s, o ajudante manda `TERM` ao PID que a própria app
  lhe passou (nunca procura processos por nome), espera 20 s, depois `KILL` e mais 10 s; só então
  desiste sem mexer em nada. Se um passo falhar, repõe a anterior. Guarda as 10 cópias mais recentes.
- **Linux:** o electron-updater do T3, como no Windows, com o `latest-linux.yml` da release. O AppImage
  troca-se sozinho; o `.deb` instala com `dpkg` e pede a palavra-passe. Desde a 1.1.0 **copia os dados
  antes de instalar**, como no Windows, para `~/.joca-studio-copias/` (a passagem 1.0.30 → 1.1.0 ainda é
  feita pela app antiga, que não copia). Compila-se no Windows, no Ubuntu 24.04 do WSL, com `joca/scripts/compilar-linux.sh <v>`: o build recusa binários que peçam glibc acima da 2.39,
  por isso um Linux mais recente não serve (a VPS tem a 2.42). A app corre no 24.04 e seguintes.

### Voltar atrás no Windows (à mão)

1. Fechar a app (também no ícone junto ao relógio).
2. Por precaução, em `%USERPROFILE%\.joca-studio\`, mudar o nome de `userdata\`, `joca\`, `memoria\`,
   `skills\` e `assistentes\` juntando `.antes-de-voltar` (por exemplo, `userdata.antes-de-voltar`). Só
   das pastas que existem na cópia escolhida (em `.joca-studio-copias\`).
3. Copiar da cópia para `%USERPROFILE%\.joca-studio\` as pastas `userdata\`, `joca\`, `memoria\`,
   `skills\` e `assistentes\` que ela tiver, e o conteúdo de `electron\` para `%APPDATA%\t3code-v2\`. Uma
   cópia feita antes da 1.1.0 não traz as rotinas, a memória, as skills nem os assistentes: nesse caso
   ficam os de agora.
4. Instalar o `.exe` da versão da cópia (o `Joca-Studio-<v>-win-x64.exe` da release dessa versão).

As migrações da base de dados não se desfazem: a app velha precisa dos dados velhos, por isso repor os
dados e instalar a versão antiga vão juntos. No Mac, `joca/scripts/atualizar-mac.sh --voltar` serve para
as duas vias.

### Telemóvel (Android)

A app procura ao abrir e, depois, no máximo de 6 em 6 h; com versão nova pergunta **Atualizar agora** ou
**Mais tarde** (o botão em Definições › Acerca continua). Descarrega o APK, confere o sha256 e só o
entrega ao Android se for o mesmo pacote, com versão maior e assinado com a nossa chave. Na primeira vez
o Android pede a autorização «Instalar apps desconhecidas» e pode pedir um toque em «Atualizar»; depois
instala sem toque (`PackageInstaller` com `USER_ACTION_NOT_REQUIRED`, Android 12+, APK com
`targetSdkVersion` ≥ 34). A app fecha e não reabre sozinha: abre-se pelo ícone.

### Registos

- Computador: `atualizacoes.log` em `~/.joca-studio-copias/` (no Windows,
  `C:\Users\<utilizador>\.joca-studio-copias\`), uma linha por passo (procurar, descarregar, copiar,
  instalar, erros); acima de 1 MB passa a `atualizacoes.log.1`. Na mesma pasta, `registo.tsv`: uma linha
  por atualização no Mac e, no Windows, `copia de=v<de> <caminho>` ou `falhou copia de=v<de>: <razão>`.
- Mac: `ultima-atualizacao.log`, o registo do último ajudante.
- Telemóvel: Definições › Acerca › «Registo das atualizações» (as últimas 10 linhas; o ficheiro guarda 200).

## A release (as 4 apps)

Tag `v<versão>`; o corpo são as notas. A versão é nossa, igual nas 4 apps, e entra no build por
`JOCA_VERSAO`. Uma release completa tem estes **15 ficheiros** (cada `.sha256` só com o hash):

| App     | Ficheiros                                                                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mac     | `Joca-Studio-<v>-mac-arm64.zip`, `….zip.sha256`, `Joca-Studio-<v>-mac-arm64.dmg`, `….dmg.sha256`                                                                        |
| Windows | `Joca-Studio-<v>-win-x64.exe`, `….exe.sha256`, `Joca-Studio-<v>-win-x64.exe.blockmap`, `latest.yml`                                                                     |
| Android | `Joca-Studio-<v>-android-arm64.apk`, `….apk.sha256`                                                                                                                     |
| Linux   | `Joca-Studio-x86_64.AppImage` (sem versão no nome, para se trocar no lugar), `….AppImage.sha256`, `Joca-Studio-<v>-linux-amd64.deb`, `….deb.sha256`, `latest-linux.yml` |

A release nasce em **rascunho** e só passa a «latest» quando tem os 15 e o `latest.yml` e o
`latest-linux.yml` dizem `version: <v>`. Assim nenhuma app vê uma versão a meio (antes, um Windows que procurasse entre a
publicação do Mac e o `--anexar` não encontrava o `latest.yml` e dava erro).

## O lançamento do áudio (antes de qualquer versão)

A app descarrega o motor de voz, os dados do eSpeak e as amostras de voz do lançamento
`audio-<versão>` do repo das versões (a versão é a de `packages/audio-cpp/src/runtime.ts`). Cria-se
uma vez por versão do motor. Antes, o código da app tem de estar no repo das versões (a etiqueta do
lançamento aponta para um commit).

São **14 ficheiros**, os de `packages/audio-cpp/SHA256SUMS`, da pasta `_audio-cpp/` (fora do repo):

| De           | Ficheiros                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| `ficheiros/` | 6 bibliotecas `audio-t3-2026.11.30-lib-*` (Linux e Windows em x64 e arm64, Mac em arm64 e x64)        |
| `ficheiros/` | `audio-t3-2026.11.30-espeak-ng-data.bin`, `espeak-ng-1.52.0.tar.gz`                                   |
| `ficheiros/` | 4 vozes `audio-t3-2026.11.17-voice-{female,male}-{1,2}.wav` e `audio-t3-2026.11.17-voices-NOTICE.txt` |
| `fonte/`     | `audio.cpp-ae2820b0f5cd2e3b78c617d950c0286bb2a79522-source.tar.gz`                                    |

O `SHA256SUMS` que está em `ficheiros/` é antigo e não vai. Numa pasta nova e vazia:

```sh
cp <_audio-cpp>/ficheiros/audio-t3-* <_audio-cpp>/ficheiros/espeak-ng-1.52.0.tar.gz \
  <_audio-cpp>/fonte/audio.cpp-*-source.tar.gz .
shasum -a 256 -c <repo>/packages/audio-cpp/SHA256SUMS      # tem de dar 14 vezes OK
{
  cat <<'NOTAS'
Speech engine of the local read-aloud voices. eSpeak NG (GPL-3.0-or-later) is linked inside the
engine, so the combined library is distributed under GPL-3.0-or-later; audio.cpp's own code is
Apache-2.0. Source code, in this release: audio.cpp-ae2820b0f5cd2e3b78c617d950c0286bb2a79522-source.tar.gz
and espeak-ng-1.52.0.tar.gz.

NOTAS
  cat audio-t3-2026.11.17-voices-NOTICE.txt
} > ../notas-audio.md
gh release create audio-t3-2026.11.30 -R MirrasPT/Joca-Studio --prerelease --latest=false \
  --title "Motor de voz t3-2026.11.30" --notes-file ../notas-audio.md *
```

Tem de ser **pré-lançamento**: assim o GitHub nunca o dá como «latest» e nenhuma app o lê como
atualização. O `publicar-versao.sh` recusa publicar (também em `--ensaio`) se ele faltar, não for
pré-lançamento ou uma soma não bater.

## Publicar uma versão

```sh
joca/scripts/publicar-versao.sh 1.0.1 --notas notas.md --ensaio   # mostra tudo, não publica
joca/scripts/publicar-versao.sh 1.0.1 --notas notas.md            # Mac + APK → rascunho
joca/scripts/publicar-versao.sh 1.0.1 --anexar <exe> latest.yml <exe>.blockmap   # Windows; publica se completa
joca/scripts/compilar-linux.sh 1.0.1                               # Linux, no Windows (WSL)
joca/scripts/publicar-versao.sh 1.0.1 --anexar <AppImage> <deb> latest-linux.yml # Linux; publica se completa
joca/scripts/publicar-versao.sh 1.0.1 --publicar-se-completa      # sem build: publica se completa
joca/scripts/publicar-versao.sh 1.0.1 --juntar                       # Mac + APK para um rascunho que já existe (Windows e Linux já lá estão)
joca/scripts/publicar-versao.sh 1.1.0 --ponte --ensaio             # só a 1.1.0: mostra a cópia para o repo antigo
joca/scripts/publicar-versao.sh 1.1.0 --ponte                      # só a 1.1.0: copia e publica no repo antigo
```

1. No Mac: compila o Mac com `JOCA_VERSAO`, faz o zip com `ditto`, chama `joca/scripts/compilar-apk.sh`
   (sem ele avisa e segue sem APK), gera os `.sha256` e cria a release em rascunho.
2. No Windows: `JOCA_VERSAO=<v> pnpm run dist:desktop:win:x64` e juntam-se os 3 ficheiros de `release/`
   com `--anexar` (o `.exe.sha256` gera-se sozinho).
3. No Windows, para o Linux: `joca/scripts/compilar-linux.sh <v>` (Ubuntu 24.04 no WSL; na primeira vez
   instala-o com as ferramentas) e juntam-se os 3 ficheiros que ele lista com `--anexar`.
4. No fim de cada um, o script lê a release: se faltar algum dos 15, lista-os e deixa-a em rascunho; se
   estiver completa, confere os dois `latest*.yml` e publica-a como «latest»
   (`gh release edit <tag> --draft=false --latest`). O `--publicar-se-completa` faz só este passo.

A tag aponta para o commit escrito dentro da app do Mac (`--target`), nunca para a ponta de um ramo: por
isso o código da versão tem de estar no repo das versões antes de publicar.

Recusa: alterações por gravar; compilar o APK com o checkout noutro commit que não o da app do Mac;
um commit que não esteja no repo das versões ou um rascunho que aponte para
outro (só na ponte não se olha para isso, porque o repo antigo não tem código); uma versão que não seja maior do que a última publicada; um repo privado; criar uma release que
já existe (usa-se `--anexar` ou `--publicar-se-completa`); `JOCA_ATUALIZACOES_URL` definido; um
`latest.yml` ou `latest-linux.yml` que não diga `version: <v>`; um `.zip`, `.exe`, `.apk` ou `.deb` cuja
app procure versões noutro repo (um build de um checkout antigo); um `.exe`, AppImage ou `.deb` sem o
`latest*.yml` do mesmo build na mesma chamada, ou que não bata com o sha512 dele; o lançamento do
áudio em falta ou errado (acima); `--ponte` noutra
versão que não a 1.1.0, antes de a release estar publicada no repo novo ou com um `.sha256` que não bate. O
`compilar-apk.sh` falha se o APK visar um SDK abaixo de 34.
O token do GitHub fica só no `gh auth` do dono: o script nunca o lê nem o mostra. Teste do script (com
um `gh` falso, sem rede): `bash joca/scripts/testes/publicar-versao.test.sh`.

## A ponte para o repo novo (só a 1.1.0)

As apps até à 1.0.30 só procuram versões em `MirrasPT/joca-studio-versoes`. A 1.1.0 já procura em
`MirrasPT/Joca-Studio`, por isso é publicada nos dois, por esta ordem:

1. Uma vez: o repo novo precisa do commit de que se vai compilar: o script recusa publicar uma versão
   cujo código não esteja lá.
2. Publicar a 1.1.0 no repo novo, como qualquer versão, até ficar «latest».
3. `joca/scripts/publicar-versao.sh 1.1.0 --ponte`: descarrega os ficheiros dessa release, confirma os
   `.sha256` e que as apps do Mac, do Windows, do Android e do `.deb` procuram versões no repo novo (o
   AppImage não se abre: o sha512 do `latest-linux.yml` liga-o ao `.deb`), cria o rascunho no antigo com as mesmas notas e publica-o
   como «latest». Os ficheiros ficam byte a byte iguais nos dois. Se ficar a meio, volta-se a correr.

No Mac, até à 1.0.30, se a versão nova for descarregada e a app fechar sem instalar, a descarga seguinte
falha com `ENOTEMPTY`. Resolve-se no Terminal com `rm -rf "$TMPDIR/joca-studio-atualizacao"` e procurando
atualizações outra vez. Da 1.1.0 em diante não acontece.

Na 1.1.0, «voltar à versão anterior» no Windows não oferece a 1.0.30, que só existe no repo antigo: volta-se
à mão (acima). No Mac corre-se `joca/scripts/atualizar-mac.sh --voltar`, que repõe a app **e** os dados: a
1.0.30 recusa a base de dados que a 1.1.0 já mudou, por isso repor só a app não chega.

O regresso sozinho à 1.0.30 só acontece se a 1.1.0 nem chegar a abrir (quem decide é o ajudante da versão que
já lá está). Se abrir e falhar depois, volta-se à mão; os dados foram copiados antes.

Da 1.1.1 em diante publica-se só no repo novo. A «latest» do antigo fica na 1.1.0 para sempre: uma
máquina desligada durante semanas passa por ela antes de ver o repo novo. O repo antigo e essa release
não se apagam enquanto houver uma máquina por passar.

Para testar sem o GitHub: `JOCA_ATUALIZACOES_URL=<url de um JSON igual ao da API>` na app (Mac e
Android). Uma build assim nunca se publica.

No Mac, o ensaio completo de uma atualização, numa cópia que não toca na app instalada, está em
`joca/scripts/ensaio-mac/ensaio.sh` (os passos estão no topo do ficheiro).
