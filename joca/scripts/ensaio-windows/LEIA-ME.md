# Ensaio da atualização no Windows (1.0.30 → 1.1.0 → 1.1.1)

**Nunca correr um instalador na conta de quem usa a app.** As duas versões têm o mesmo
identificador: o instalador lê o registo, desinstala a versão que lá está, fecha os processos da
pasta de instalação e instala por cima. Há dois níveis de ensaio.

## Parte 1: sem instalar (corre já, na máquina de qualquer pessoa)

Usa os ficheiros da app tirados do instalador, com perfil, pasta de dados e servidor de versões
próprios. O «instalador» que a app chega a lançar é o `instalador-falso.cs`, que só anota os
argumentos. Precisa de Node, do 7-Zip e de 4 GB de memória livre.

```powershell
$t = "$env:TEMP\ensaio-joca"
gh release download v1.0.30 -R MirrasPT/joca-studio-versoes -p "Joca-Studio-1.0.30-win-x64.exe" -D "$t\release"
$s = "joca\scripts\ensaio-windows\ensaio.mjs"
node $s preparar  --pasta "$t\trabalho" --instalador "$t\release\Joca-Studio-1.0.30-win-x64.exe"
node $s dados     --pasta "$t\trabalho"                    # 2 projetos, 3 chats, 2 rotinas, definições, memória
node $s atualizar --pasta "$t\trabalho" --falha descarga   # ficheiro estragado
node $s atualizar --pasta "$t\trabalho" --falha corte      # ligação cortada a meio
node $s atualizar --pasta "$t\trabalho" --falha copia      # a cópia dos dados não se consegue escrever
node $s atualizar --pasta "$t\trabalho"                    # cópia, instalador chamado, app reaberta
node $s voltar    --pasta "$t\trabalho"                    # repõe a cópia e abre a 1.0.30
node $s migrar    --pasta "$t\trabalho" --instalador <Joca-Studio-1.1.0-win-x64.exe>   # quando existir
```

Cada passo grava as contagens em `<trabalho>\registo\`. Sai com erro se faltar um projeto, chat,
rotina ou ficheiro de memória, na cópia ou nos dados.

O que o guião faz para não tocar na app instalada (não tirar):

- `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP` e `T3CODE_HOME` apontam para a pasta de trabalho,
  o que dá outro perfil, outro trinco de instância única e outra porta.
- Grava `desktop-settings.json` e `cli-command-first-launch` antes do primeiro arranque: sem eles, a
  app acrescenta a sua pasta `bin` ao PATH **verdadeiro** (registo do Windows).
- A app regista-se como dona dos links `t3code://` em **cada** arranque. O guião guarda a chave
  antes e repõe-na depois. Se for interrompido a meio: `node $s repor-links --pasta <trabalho>`.
- Outro `AppUserModelID`, sem abrir no arranque do sistema, e a janela só resolve o próprio PC.
- Agentes desligados (o Claude aponta para um programa que não existe): não se gasta nada.

O que esta parte **não** prova: o instalador verdadeiro (desinstalar a antiga, escrever a nova,
atalhos, registo) e a app 1.1.0 a correr depois dele.

## Parte 2: instalador verdadeiro, dentro do Windows Sandbox

Máquina descartável: fecha-se e desaparece. Precisa de Windows Pro ou Enterprise, 4 GB de memória
(8 recomendados) e de ligar a funcionalidade uma vez, como administrador, com reinício:

```powershell
Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All
```

Ainda **por correr**: os passos abaixo não foram verificados.

1. No PC, juntar numa pasta `entrada\`: o `ensaio.mjs`; `dados\` (cópia de
   `<trabalho>\perfil\.joca-studio` feita logo a seguir a `dados`); o instalador 1.0.30; e
   `v110\` e `v111\`, cada uma com `latest.yml`, o `.exe` e o `.blockmap` dessa versão.
2. `ensaio.wsb` (a rede desligada impede a app de chegar ao repositório verdadeiro):

```xml
<Configuration>
  <Networking>Disable</Networking>
  <MemoryInMB>6144</MemoryInMB>
  <MappedFolders>
    <MappedFolder>
      <HostFolder>C:\Users\dev\ensaio\entrada</HostFolder>
      <SandboxFolder>C:\entrada</SandboxFolder>
      <ReadOnly>true</ReadOnly>
    </MappedFolder>
  </MappedFolders>
</Configuration>
```

3. Lá dentro, instalar a 1.0.30, pôr os dados e servir a 1.1.0 (o `.exe` instalado faz de Node):

```powershell
C:\entrada\Joca-Studio-1.0.30-win-x64.exe /S | Out-Null
Copy-Item C:\entrada\dados "$env:USERPROFILE\.joca-studio" -Recurse
setx T3CODE_DESKTOP_MOCK_UPDATES true
setx T3CODE_DESKTOP_MOCK_UPDATE_SERVER_PORT 3000
$app = "$env:LOCALAPPDATA\Programs\t3code\Joca Studio.exe"
$env:ELECTRON_RUN_AS_NODE = "1"
Start-Process $app "C:\entrada\ensaio.mjs servir --pasta C:\t --feed C:\entrada\v110"
Remove-Item Env:\ELECTRON_RUN_AS_NODE
```

4. Numa consola **nova** (para apanhar o `setx`), contar, abrir a app, e em Definições → Acerca
   procurar, descarregar e instalar. Contar outra vez:

```powershell
$env:ELECTRON_RUN_AS_NODE = "1"
& $app C:\entrada\ensaio.mjs contar --pasta C:\t --dados "$env:USERPROFILE\.joca-studio\userdata" | Out-Host
```

Conferir: versão 1.1.0, contagens iguais, cópia em `%USERPROFILE%\.joca-studio-copias` com
`copia-ok.json`, um só «Joca Studio» nas aplicações instaladas, os links `t3code://` a abrir a app.

5. 1.1.0 → 1.1.1: fechar o servidor, servir `v111\` e repetir. Na 1.1.0 verdadeira a app já procura
   no repositório novo; o servidor local continua a mandar por causa das duas variáveis.
6. Falha a meio: repetir de um Sandbox novo e, durante a instalação, terminar o instalador
   (`Stop-Process` do processo `Joca-Studio-…`). O desinstalador da antiga corre **antes** de copiar a
   nova, por isso pode ficar sem app: a saída é correr outra vez o instalador 1.0.30. Os dados ficam
   em `%USERPROFILE%\.joca-studio` (o instalador não lhes toca) e há cópia.
7. Voltar à 1.0.30 depois da 1.1.0: fechar a app, instalar a 1.0.30 (`/S`), trocar a pasta
   `userdata` pela da cópia feita antes da atualização, abrir e contar.

Fica fora dos dois níveis: uma 1.0.30 e uma 1.1.0 ligadas uma à outra.
