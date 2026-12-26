#!/usr/bin/env bash
# Joca Studio — publica uma versão no repo público das versões: o de packages/shared/src/jocaVersoes.ts,
# que é onde as apps a procuram.
#
# O contrato (o mesmo das 4 apps) está em docs/joca/ATUALIZAR.md: uma release por versão, tag v<versão>,
# os 15 ficheiros de ficheiros_esperados (instaláveis com nomes fixos e <nome>.sha256 só com o hash).
# A release nasce em rascunho (as apps leem releases/latest, que não vê rascunhos) e só passa a
# «latest» quando tem os 15 ficheiros e o latest.yml e o latest-linux.yml dizem a versão certa.
#
# Uso:
#   joca/scripts/publicar-versao.sh <versão> [--notas <ficheiro.md>] [--ensaio] [--sem-build]
#       compila o Mac (dmg + zip) e o APK com essa versão e cria a release v<versão> em rascunho.
#   joca/scripts/publicar-versao.sh <versão> --anexar <ficheiros…> [--ensaio]
#       junta ficheiros (ex.: o .exe, latest.yml e .blockmap compilados no Windows; o AppImage, o .deb e o
#       latest-linux.yml do joca/scripts/compilar-linux.sh) ao rascunho.
#   joca/scripts/publicar-versao.sh <versão> --publicar-se-completa [--ensaio]
#       sem build: publica o rascunho como «latest» se já tiver os 15 ficheiros; senão diz o que falta.
#   joca/scripts/publicar-versao.sh 1.1.0 --ponte [--ensaio]
#       só a 1.1.0: copia a release já publicada para o repo antigo (o único que as apps até à 1.0.30 leem),
#       com os mesmos ficheiros e notas, e publica-a lá como «latest».
# Opções:
#   --notas <ficheiro.md>  corpo da release (as notas da versão); sem ele, «JOCA STUDIO <versão>» e o commit.
#   --ensaio               mostra tudo (ficheiros, hashes, comandos do gh) sem publicar nada.
#   --juntar               a release v<versão> já existe em rascunho (ex.: criada com o Windows e o Linux): compila o
#                          Mac e o APK e junta-os a esse rascunho em vez de a criar; publica se ficar completa.
#   --sem-build            usa o .dmg e a .app que já estão em release/ (têm de ser desta versão).
#
# Criar e --anexar acabam com o mesmo passo do --publicar-se-completa.
# Antes de tudo, o lançamento do áudio (audio-<versão>, docs/joca/ATUALIZAR.md) tem de estar no repo das
# versões, como pré-lançamento e com as somas de packages/audio-cpp/SHA256SUMS: é de lá que a app
# descarrega o motor de voz.
# A tag aponta para o commit que está dentro da app compilada, nunca para a ponta de um ramo.
# Recusa: alterações por gravar; um commit que não esteja no repo das versões;
# compilar o APK de um checkout que não seja o commit da app do Mac;
# uma versão que não seja maior do que a última publicada; criar uma release que já existe;
# JOCA_ATUALIZACOES_URL definido (build de teste); um latest.yml ou latest-linux.yml que não seja desta versão;
# um .zip, .exe, .apk ou .deb cuja app procure versões noutro repo; um .exe, AppImage ou .deb que não seja o
# que o latest*.yml descreve (sha512); uma ponte de outra versão ou por publicar; um lançamento do áudio em
# falta, que não seja pré-lançamento (as apps liam-no como atualização) ou com uma soma que não bate.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
. "$REPO/joca/scripts/node-da-casa.sh"
export PATH="$REPO/node_modules/.bin:$PATH"
export RUSTUP_HOME="$HOME/.cache/joca-studio-t3-rust/rustup"
export CARGO_HOME="$HOME/.cache/joca-studio-t3-rust/cargo"
export PATH="$CARGO_HOME/bin:$PATH"

falha() { echo "ERRO: $*" >&2; exit 1; }
diz() { printf '\n== %s\n' "$*"; }

# Onde a app procura versões, lido do único sítio onde o endereço está escrito.
de_jocaversoes() { sed -n "s/^export const $1 = \"\([^\"]*\)\";.*/\1/p" "$REPO/packages/shared/src/jocaVersoes.ts"; }
DONO=$(de_jocaversoes REPO_VERSOES_DONO); NOME=$(de_jocaversoes REPO_VERSOES_NOME)
[ -n "$DONO" ] && [ -n "$NOME" ] || falha "Não li o repo das versões de packages/shared/src/jocaVersoes.ts."
REPO_VERSOES="$DONO/$NOME"
# Onde se publica: o mesmo, exceto na ponte. As apps até à 1.0.30 só leem o repo antigo, por isso a
# «latest» dele fica para sempre na 1.1.0.
REPO_PUBLICAR="$REPO_VERSOES"
REPO_PONTE="MirrasPT/joca-studio-versoes"
VERSAO_PONTE="1.1.0"
[ "$(tr '[:upper:]' '[:lower:]' <<<"$REPO_VERSOES")" != "$(tr '[:upper:]' '[:lower:]' <<<"$REPO_PONTE")" ] ||
  falha "O repo das versões é o da ponte ($REPO_PONTE): publicava-se lá sem --ponte."

VERSAO="${1:-}"
[ $# -gt 0 ] && shift
# Igual ao compilar-apk.sh: o versionCode do Android é major*10000 + minor*100 + patch.
[[ "$VERSAO" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)$ ]] ||
  falha "Uso: $0 <versão x.y.z> (minor e patch até 99); recebi «${VERSAO}»."
TAG="v$VERSAO"

ENSAIO=0; BUILD=1; NOTAS=""; ANEXAR=(); SO_PUBLICAR=0; JUNTAR=0; PONTE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --ensaio) ENSAIO=1 ;;
    --sem-build) BUILD=0 ;;
    --juntar) JUNTAR=1 ;;
    --publicar-se-completa) SO_PUBLICAR=1 ;;
    --ponte) PONTE=1 ;;
    --notas) NOTAS="${2:?--notas pede um ficheiro}"; shift ;;
    --anexar)
      shift
      while [ $# -gt 0 ] && [[ "$1" != --* ]]; do ANEXAR+=("$1"); shift; done
      [ ${#ANEXAR[@]} -gt 0 ] || falha "--anexar pede pelo menos um ficheiro."
      continue ;;
    -h|--help) sed -n '2,39p' "$0"; exit 0 ;;
    *) falha "Opção desconhecida: $1" ;;
  esac
  shift
done

# Uma build com JOCA_ATUALIZACOES_URL procura versões noutro sítio: nunca vai para o repo das versões.
[ -z "${JOCA_ATUALIZACOES_URL+definido}" ] ||
  falha "JOCA_ATUALIZACOES_URL está definido (só para builds de teste). Abre outro terminal sem ele."

if [ "$PONTE" = 1 ]; then
  [ "$VERSAO" = "$VERSAO_PONTE" ] || falha "--ponte é só para a $VERSAO_PONTE (pediste a $VERSAO)."
  [ ${#ANEXAR[@]} -eq 0 ] && [ "$JUNTAR$SO_PUBLICAR$BUILD" = 001 ] && [ -z "$NOTAS" ] ||
    falha "--ponte só se combina com --ensaio."
  REPO_PUBLICAR="$REPO_PONTE"
fi

# x.y.z → número comparável (minor e patch até 99, como acima).
numero() { local a b c; IFS=. read -r a b c <<<"$1"; echo $((a * 10000 + b * 100 + c)); }
instalavel() { case "$1" in *.zip|*.dmg|*.exe|*.apk|*.AppImage|*.deb) return 0 ;; *) return 1 ;; esac; }
hash_de() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi |
    cut -d' ' -f1
}
gerar_sha256() { hash_de "$1" > "$1.sha256"; }

# O bsdtar abre o .exe e o .deb. O Windows já o traz, com o nome tar.exe; o tar do Git Bash é outro e não serve.
BSDTAR=$(command -v bsdtar || true)
[ -n "$BSDTAR" ] || [ ! -x /c/Windows/System32/tar.exe ] || BSDTAR=/c/Windows/System32/tar.exe
tem_ferramenta() {
  case "$1" in
    *.deb|*.exe) [ -n "$BSDTAR" ] || falha "Falta o bsdtar nesta máquina para abrir $(basename "$1")." ;;
    *.zip|*.apk) command -v unzip >/dev/null 2>&1 || falha "Falta o unzip nesta máquina para abrir $(basename "$1")." ;;
  esac
}

# O app-update.yml (no stdin) tem de apontar para o repo das versões (linhas inteiras).
aponta_para_versoes() {
  local texto
  texto=$(tr -d '\r')
  grep -qx "owner: $DONO" <<<"$texto" && grep -qx "repo: $NOME" <<<"$texto"
}

# A app dentro de cada instalável tem de procurar versões em REPO_VERSOES: compilada de um checkout antigo,
# deixava essas máquinas presas ao repo antigo. O .dmg e o AppImage não se abrem aqui: saem do mesmo build
# que o zip do Mac e o .deb.
confere_destino() {
  local f="$1" texto off tmp certo=1
  case "$f" in
    *.zip) unzip -p "$f" "Joca Studio.app/Contents/Resources/app-update.yml" | aponta_para_versoes ;;
    *.deb) "$BSDTAR" -xOf "$f" 'data.tar.*' | "$BSDTAR" -xOf - '*resources/app-update.yml' | aponta_para_versoes ;;
    *.exe)
      # O instalador NSIS leva a app num 7z a meio do ficheiro, que o bsdtar só lê à parte.
      off=$(LC_ALL=C grep -abo $'7z\xbc\xaf\x27\x1c' "$f" | LC_ALL=C head -n 1 | LC_ALL=C cut -d: -f1)
      [ -n "$off" ] || return 1
      tmp=$(mktemp "${TMPDIR:-/tmp}/joca-exe.XXXXXX") || return 1
      tail -c +$((off + 1)) "$f" > "$tmp" && "$BSDTAR" -xOf "$tmp" resources/app-update.yml | aponta_para_versoes && certo=0
      rm -f "$tmp"; return "$certo" ;;
    *.apk)
      texto=$(unzip -p "$f" assets/app.config) || return 1
      grep -qF "\"jocaAtualizacoesUrl\":\"https://api.github.com/repos/$REPO_VERSOES/releases/latest\"" <<<"$texto" ;;
  esac
}

# «<ficheiro> <sha512>» de cada entrada de «files:» de um latest*.yml do electron-builder.
listados() {
  tr -d '\r' < "$1" |
    awk '$1 == "-" && $2 == "url:" { nome = $3; next } nome != "" && $1 == "sha512:" { print nome, $2; nome = "" }'
}

# Os instaláveis do Windows e do Linux andam com o latest*.yml do mesmo build. O AppImage não se abre
# aqui e não leva versão no nome: é o sha512 que o liga ao .deb que se conferiu.
confere_manifestos() {
  local f m yml nome soma achado manifesto
  for f in "$@"; do
    case "${f##*/}" in
      *.exe) yml=latest.yml ;;
      *.AppImage|*.deb) yml=latest-linux.yml ;;
      latest.yml|latest-linux.yml)
        [ -n "$(listados "$f")" ] || falha "${f##*/} não lista ficheiros com sha512."
        while read -r nome soma; do
          achado=""
          for m in "$@"; do [ "${m##*/}" = "$nome" ] && achado="$m"; done
          [ -n "$achado" ] || falha "${f##*/} lista $nome, que não vem junto: envia-os na mesma chamada."
          [ "$(openssl dgst -sha512 -binary "$achado" | openssl base64 -A)" = "$soma" ] ||
            falha "$nome não é o que o ${f##*/} descreve (sha512)."
        done < <(listados "$f")
        continue ;;
      *) continue ;;
    esac
    manifesto=""
    for m in "$@"; do [ "${m##*/}" = "$yml" ] && manifesto="$m"; done
    [ -n "$manifesto" ] || falha "${f##*/} envia-se junto com o $yml do mesmo build."
    listados "$manifesto" | cut -d' ' -f1 | grep -qxF "${f##*/}" || falha "O $yml não lista ${f##*/}."
  done
}

# Os 15 ficheiros de uma release completa (as 4 apps).
ficheiros_esperados() {
  local b="Joca-Studio-$1"
  printf '%s\n' "$b-mac-arm64.zip" "$b-mac-arm64.zip.sha256" "$b-mac-arm64.dmg" "$b-mac-arm64.dmg.sha256" \
    "$b-win-x64.exe" "$b-win-x64.exe.sha256" "$b-win-x64.exe.blockmap" latest.yml \
    "$b-android-arm64.apk" "$b-android-arm64.apk.sha256" \
    Joca-Studio-x86_64.AppImage Joca-Studio-x86_64.AppImage.sha256 "$b-linux-amd64.deb" "$b-linux-amd64.deb.sha256" \
    latest-linux.yml
}

# O latest.yml e o latest-linux.yml do electron-builder começam por «version: <v>» (o Windows e o Linux
# instalam o que eles disserem).
latest_yml_desta_versao() {
  local texto
  texto=$(tr -d '\r' < "$1") || return 1
  grep -Eq "^version: ['\"]?${VERSAO//./[.]}['\"]?[[:space:]]*\$" <<<"$texto"
}

# Sem --target, o GitHub punha a tag na ponta do ramo principal, que pode já não ser o que se compilou.
confere_commit() {
  [[ "$1" =~ ^[0-9a-f]{40}$ ]] || falha "«$1» não é um commit completo: a tag ficava no sítio errado."
  [ "$(gh api "repos/$REPO_PUBLICAR/commits/$1" --jq .sha 2>/dev/null || true)" != "$1" ] || return 0
  [ "$ENSAIO" = 1 ] || falha "O commit $1 não está em $REPO_PUBLICAR: envia-o para lá primeiro."
  echo "Aviso: o commit $1 não está em $REPO_PUBLICAR; fora do ensaio parava aqui."
}

# Os descarregamentos do motor de voz. Só um pré-lançamento garante que nunca fica como «latest».
confere_audio() {
  local versao tag estado soma nome
  versao=$(sed -n 's/^export const AUDIO_CPP_VERSION = "\([^"]*\)";.*/\1/p' "$REPO/packages/audio-cpp/src/runtime.ts")
  [ -n "$versao" ] || falha "Não li a versão do motor de voz de packages/audio-cpp/src/runtime.ts."
  tag="audio-$versao"
  estado=$(gh api "repos/$REPO_VERSOES/releases/tags/$tag" \
    --jq '.prerelease, (.assets[] | "\(.digest) \(.name)")' 2>/dev/null | tr -d '\r') ||
    falha "Falta o lançamento do áudio $tag em $REPO_VERSOES (publicado, não em rascunho): sem ele a voz não se instala."
  [ "${estado%%$'\n'*}" = true ] ||
    falha "O $tag não é um pré-lançamento: as apps liam-no como atualização. Corre: gh release edit $tag -R $REPO_VERSOES --prerelease --latest=false"
  while read -r soma nome; do
    grep -qxF "sha256:${soma} ${nome}" <<<"$estado" ||
      falha "No $tag, o ${nome} falta ou a soma não bate com packages/audio-cpp/SHA256SUMS."
  done < <(tr -d '\r' < "$REPO/packages/audio-cpp/SHA256SUMS")
  echo "Áudio: o $tag está lá, como pré-lançamento, com as somas certas."
}

# Publica o rascunho como «latest» só se tiver os 15 ficheiros e os dois latest*.yml desta versão.
publicar_se_completa() {
  local estado rascunho="" nome n tmp yml total em_falta=() nomes=()
  local editar=(gh release edit "$TAG" -R "$REPO_PUBLICAR" --draft=false --latest)
  diz "Estado da release $TAG"
  if ! estado=$(gh release view "$TAG" -R "$REPO_PUBLICAR" --json isDraft,assets --jq '.isDraft, .assets[].name' 2>/dev/null); then
    [ "$ENSAIO" = 1 ] || falha "Não consegui ler a release $TAG (gh release view)."
    echo "Ensaio: a release $TAG ainda não existe. Quando estiver completa correria:"
    printf ' %q' "${editar[@]}"; echo
    return 0
  fi
  while IFS= read -r nome; do
    nome="${nome%$'\r'}"
    if [ -z "$rascunho" ]; then rascunho="$nome"; elif [ -n "$nome" ]; then nomes+=("$nome"); fi
  done <<<"$estado"
  case "$rascunho" in
    true) ;;
    false) echo "A release $TAG já está publicada; nada a fazer."; return 0 ;;
    *) falha "Resposta inesperada do gh release view (isDraft «${rascunho}»)." ;;
  esac
  while IFS= read -r nome; do
    for n in ${nomes[@]+"${nomes[@]}"}; do [ "$n" = "$nome" ] && continue 2; done
    em_falta+=("$nome")
  done < <(ficheiros_esperados "$VERSAO")
  if [ ${#em_falta[@]} -gt 0 ]; then
    total=$(ficheiros_esperados "$VERSAO" | wc -l | tr -d ' ')
    echo "Faltam ${#em_falta[@]} de $total ficheiros:"
    printf '  %s\n' "${em_falta[@]}"
    echo "A release $TAG fica em rascunho (as apps não a veem)."
    if [ "$ENSAIO" = 1 ]; then echo "Quando estiver completa correria:"; printf ' %q' "${editar[@]}"; echo; fi
    return 0
  fi
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/joca-latest-yml.XXXXXX")
  for yml in latest.yml latest-linux.yml; do
    if ! gh release download "$TAG" -R "$REPO_PUBLICAR" -p "$yml" -D "$tmp" >/dev/null; then
      rm -rf "$tmp"; falha "Não consegui descarregar o $yml de $TAG; fica em rascunho."
    fi
    if ! latest_yml_desta_versao "$tmp/$yml"; then
      rm -rf "$tmp"; falha "O $yml de $TAG não diz «version: ${VERSAO}»; fica em rascunho. Volta a anexar o certo."
    fi
  done
  rm -rf "$tmp"
  echo "Os 15 ficheiros estão lá e os dois latest*.yml dizem $VERSAO."
  # O repo antigo só guarda instaladores: a tag da ponte não aponta para código.
  [ "$PONTE" = 1 ] ||
    confere_commit "$(gh release view "$TAG" -R "$REPO_PUBLICAR" --json targetCommitish --jq .targetCommitish)"
  if [ "$ENSAIO" = 1 ]; then diz "Ensaio: não se publica nada. Comando:"; printf ' %q' "${editar[@]}"; echo; return 0; fi
  "${editar[@]}"
  diz "Publicada como «latest»: https://github.com/$REPO_PUBLICAR/releases/tag/$TAG"
}

# Estado do repo das versões (só leitura).
if ! gh api "repos/$REPO_PUBLICAR" --jq .private > /tmp/joca-versoes-privado.$$ 2>/dev/null; then
  rm -f /tmp/joca-versoes-privado.$$
  [ "$ENSAIO" = 1 ] || falha "O repo $REPO_PUBLICAR não existe ou não é acessível (gh api). Cria-o público primeiro."
  echo "Aviso: o repo $REPO_PUBLICAR não existe (ou o gh não o vê). No ensaio continua-se."
  ULTIMA=""
else
  [ "$(cat /tmp/joca-versoes-privado.$$)" = "false" ] || { rm -f /tmp/joca-versoes-privado.$$;
    falha "O repo $REPO_PUBLICAR é privado: as apps não o conseguem ler sem token."; }
  rm -f /tmp/joca-versoes-privado.$$
  # Sem releases o gh devolve o JSON do 404 no stdout mesmo com --jq: só conta uma tag com forma de versão.
  ULTIMA=$(gh api "repos/$REPO_PUBLICAR/releases/latest" --jq .tag_name 2>/dev/null || true)
  [[ "$ULTIMA" =~ ^v?[0-9]+\.[0-9]+\.[0-9]+$ ]] || ULTIMA=""
fi
echo "Última versão publicada: ${ULTIMA:-nenhuma}"
confere_audio

# ---------- ponte: a release já publicada, copiada para o repo antigo ----------
if [ "$PONTE" = 1 ]; then
  if RASCUNHO=$(gh release view "$TAG" -R "$REPO_PUBLICAR" --json isDraft --jq .isDraft 2>/dev/null); then
    [ "$RASCUNHO" = true ] || { echo "A release $TAG já está publicada em $REPO_PUBLICAR; nada a fazer."; exit 0; }
  else
    RASCUNHO=""
  fi
  [ "$(gh release view "$TAG" -R "$REPO_VERSOES" --json isDraft --jq .isDraft 2>/dev/null)" = false ] ||
    falha "A release $TAG ainda não está publicada em $REPO_VERSOES: publica-a lá primeiro."
  TMP_PONTE=$(mktemp -d "${TMPDIR:-/tmp}/joca-ponte.XXXXXX")
  trap 'rm -rf "$TMP_PONTE"' EXIT
  mkdir "$TMP_PONTE/ficheiros"
  diz "Descarregar $TAG de $REPO_VERSOES"
  gh release download "$TAG" -R "$REPO_VERSOES" -D "$TMP_PONTE/ficheiros"
  while IFS= read -r nome; do
    [ -f "$TMP_PONTE/ficheiros/$nome" ] || falha "A release $TAG de $REPO_VERSOES não tem $nome."
  done < <(ficheiros_esperados "$VERSAO")
  # O que se publicar na ponte fica lá para sempre: confere-se tudo antes.
  for f in "$TMP_PONTE"/ficheiros/*; do
    instalavel "$f" || continue
    [ "$(hash_de "$f")" = "$(tr -d '\r' < "$f.sha256" | cut -d' ' -f1)" ] ||
      falha "$(basename "$f") não bate com o .sha256: não há ponte."
    tem_ferramenta "$f"
    confere_destino "$f" ||
      falha "$(basename "$f") não procura versões em $REPO_VERSOES (ou não deu para o ler): não há ponte."
  done
  confere_manifestos "$TMP_PONTE"/ficheiros/*
  gh release view "$TAG" -R "$REPO_VERSOES" --json body --jq .body > "$TMP_PONTE/notas.md"
  FICHEIROS=("$TMP_PONTE"/ficheiros/*)
  if [ -n "$RASCUNHO" ]; then # rascunho de uma tentativa que ficou a meio
    COMANDO=(gh release upload "$TAG" -R "$REPO_PUBLICAR" --clobber "${FICHEIROS[@]}")
  else
    COMANDO=(gh release create "$TAG" -R "$REPO_PUBLICAR" --draft --title "JOCA STUDIO $VERSAO" --notes-file "$TMP_PONTE/notas.md" "${FICHEIROS[@]}")
  fi
  if [ "$ENSAIO" = 1 ]; then diz "Ensaio: não se cria nada. Comando:"; printf ' %q' "${COMANDO[@]}"; echo; else
    "${COMANDO[@]}"
  fi
  publicar_se_completa
  exit 0
fi

# ---------- juntar ficheiros a uma release que já existe ----------
if [ ${#ANEXAR[@]} -gt 0 ]; then
  if [ "$ENSAIO" = 0 ]; then
    gh release view "$TAG" -R "$REPO_PUBLICAR" >/dev/null 2>&1 || falha "A release $TAG ainda não existe."
  fi
  # Com dois ficheiros do mesmo nome, só um era conferido e não se sabia qual ficava na release.
  REPETIDOS=$(for f in "${ANEXAR[@]}"; do basename "$f"; done | sort | uniq -d)
  [ -z "$REPETIDOS" ] || falha "Há dois ficheiros com o mesmo nome (${REPETIDOS}): não se envia nada."
  for f in "${ANEXAR[@]}"; do
    [ -f "$f" ] || falha "Não encontro $f."
    case "$(basename "$f")" in
      *.sha256) falha "$(basename "$f"): os .sha256 são feitos aqui, a partir de cada ficheiro. Não se passam." ;;
      "Joca-Studio-$VERSAO-"*|Joca-Studio-x86_64.AppImage) ;; # o AppImage não leva versão no nome (troca-se no lugar)
      latest.yml|latest-linux.yml) latest_yml_desta_versao "$f" || falha "$f não diz «version: ${VERSAO}»: não se envia nada." ;;
      *) falha "$(basename "$f") não é desta versão (esperava Joca-Studio-$VERSAO-…, latest.yml ou latest-linux.yml)." ;;
    esac
    tem_ferramenta "$f"
    confere_destino "$f" || falha "$f não procura versões em $REPO_VERSOES (ou não deu para o ler): não se envia nada."
  done
  confere_manifestos "${ANEXAR[@]}"
  ENVIAR=()
  for f in "${ANEXAR[@]}"; do
    ENVIAR+=("$f")
    if instalavel "$f"; then gerar_sha256 "$f"; ENVIAR+=("$f.sha256"); fi
  done
  diz "Ficheiros a juntar a $TAG"
  for f in "${ENVIAR[@]}"; do printf '  %s (%s)\n' "$(basename "$f")" "$(du -h "$f" | cut -f1)"; done
  COMANDO=(gh release upload "$TAG" -R "$REPO_PUBLICAR")
  # Num rascunho, que as apps não veem, reenviar o conjunto substitui o que ficou de um envio a meio.
  if [ "$(gh release view "$TAG" -R "$REPO_PUBLICAR" --json isDraft --jq .isDraft 2>/dev/null)" = true ]; then
    COMANDO+=(--clobber)
  fi
  COMANDO+=("${ENVIAR[@]}")
  if [ "$ENSAIO" = 1 ]; then diz "Ensaio: não se envia nada. Comando:"; printf ' %q' "${COMANDO[@]}"; echo; else
    "${COMANDO[@]}"
    diz "Juntados a https://github.com/$REPO_PUBLICAR/releases/tag/$TAG"
  fi
  publicar_se_completa
  exit 0
fi

# ---------- só publicar o rascunho, sem build ----------
if [ "$SO_PUBLICAR" = 1 ]; then
  publicar_se_completa
  exit 0
fi

# ---------- versão nova ----------
if [ -n "$ULTIMA" ]; then
  ANTERIOR="${ULTIMA#v}"
  [[ "$ANTERIOR" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || falha "A última tag publicada ($ULTIMA) não é x.y.z."
  [ "$(numero "$VERSAO")" -gt "$(numero "$ANTERIOR")" ] ||
    falha "A versão $VERSAO não é maior do que a última publicada ($ANTERIOR)."
fi
EXISTE=0
if gh release view "$TAG" -R "$REPO_PUBLICAR" >/dev/null 2>&1; then
  if [ "$JUNTAR" = 1 ] && [ "$(gh release view "$TAG" -R "$REPO_PUBLICAR" --json isDraft --jq .isDraft)" = true ]; then
    EXISTE=1
  else
    falha "A release $TAG já existe; usa --anexar ou --publicar-se-completa (ou --juntar, se for um rascunho)."
  fi
fi
[ -z "$NOTAS" ] || [ -f "$NOTAS" ] || falha "Não encontro as notas: $NOTAS"

cd "$REPO"
COMMIT=$(git rev-parse HEAD)
DMG="$REPO/release/Joca-Studio-$VERSAO-mac-arm64.dmg"
if [ "$BUILD" = 1 ]; then
  [ -z "$(git status --porcelain -- . ':!*.md')" ] ||
    falha "Há alterações por gravar: o que se compilava não era o commit $COMMIT."
  confere_commit "$COMMIT"
  diz "Build do Mac $VERSAO ($COMMIT)"
  inicio=$(date +%s)
  pnpm install --frozen-lockfile
  JOCA_VERSAO="$VERSAO" pnpm run dist:desktop:dmg:arm64
  [ -f "$DMG" ] && [ "$(stat -f %m "$DMG")" -ge "$inicio" ] || falha "O build não produziu $DMG."
fi
[ -f "$DMG" ] || falha "Não encontro o .dmg: $DMG"

SAIDA="$REPO/release/versao-$VERSAO"
rm -rf "$SAIDA"; mkdir -p "$SAIDA"
cp "$DMG" "$SAIDA/"
# O zip sai da mesma .app que vai no .dmg (o build não deixa a .app solta em release/).
diz "Zip do Mac (ditto, como o atualizador o espera)"
MNT=$(mktemp -d /tmp/joca-publicar-dmg.XXXXXX)
trap 'hdiutil detach "$MNT" >/dev/null 2>&1 || true; rmdir "$MNT" 2>/dev/null || true' EXIT
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
APP="$MNT/Joca Studio.app"
[ -d "$APP" ] || falha "O .dmg não tem «Joca Studio.app»."
VERSAO_APP=$(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString)
[ "$VERSAO_APP" = "$VERSAO" ] || falha "O .dmg tem a $VERSAO_APP, não a $VERSAO (corre sem --sem-build)."
aponta_para_versoes < "$APP/Contents/Resources/app-update.yml" ||
  falha "O app-update.yml da app não aponta para $REPO_VERSOES."
# Vale o commit que o build escreveu na app: com --sem-build, o checkout pode já ir noutro.
COMPILADO=$(LC_ALL=C grep -aoE '"t3codeCommitHash": *"[0-9a-f]+"' "$APP/Contents/Resources/app.asar" |
  LC_ALL=C head -n 1 | cut -d'"' -f4 || true)
COMMIT=$(git rev-parse --verify --quiet "${COMPILADO:-nenhum}^{commit}") ||
  falha "A app não diz de que commit é (ou esse commit não está neste checkout)."
confere_commit "$COMMIT"
ditto -c -k --keepParent "$APP" "$SAIDA/Joca-Studio-$VERSAO-mac-arm64.zip"
hdiutil detach "$MNT" >/dev/null; trap - EXIT; rmdir "$MNT" 2>/dev/null || true

APK_SCRIPT="$REPO/joca/scripts/compilar-apk.sh"
if [ -x "$APK_SCRIPT" ]; then
  # O APK compila-se do checkout, que tem de ser o commit da app: a etiqueta é uma só para as duas.
  [ "$(git rev-parse HEAD)" = "$COMMIT" ] ||
    falha "O APK saía de outro commit: o checkout não está em $COMMIT. Muda para lá e volta a correr."
  [ -z "$(git status --porcelain -- . ':!*.md')" ] ||
    falha "Há alterações por gravar: o APK não saía do commit $COMMIT."
  diz "APK do telemóvel ($APK_SCRIPT $VERSAO)"
  APK=$(JOCA_APK_SAIDA="$SAIDA" "$APK_SCRIPT" "$VERSAO" | tail -1)
  [ -f "$APK" ] && [ "$(basename "$APK")" = "Joca-Studio-$VERSAO-android-arm64.apk" ] ||
    falha "O compilar-apk.sh não devolveu Joca-Studio-$VERSAO-android-arm64.apk (devolveu «${APK}»)."
else
  echo "Aviso: $APK_SCRIPT ainda não existe; a release segue sem APK (junta-o depois com --anexar)."
fi

for f in "$SAIDA"/*; do
  if instalavel "$f"; then
    tem_ferramenta "$f"
    confere_destino "$f" || falha "$(basename "$f") não procura versões em $REPO_VERSOES: nada se publica."
    gerar_sha256 "$f"
  fi
done
if [ -n "$NOTAS" ]; then cp "$NOTAS" "$SAIDA/notas.md"; else
  printf 'JOCA STUDIO %s (commit %s).\n' "$VERSAO" "$COMMIT" > "$SAIDA/notas.md"; fi

diz "Release $TAG em $REPO_PUBLICAR"
for f in "$SAIDA"/*; do
  [ "$(basename "$f")" = notas.md ] && continue
  printf '  %-48s %6s  %s\n' "$(basename "$f")" "$(du -h "$f" | cut -f1)" \
    "$( [ "${f%.sha256}" != "$f" ] && cat "$f" || true)"
done
echo "Notas:"; sed 's/^/  | /' "$SAIDA/notas.md"
FICHEIROS=()
for f in "$SAIDA"/*; do [ "$(basename "$f")" = notas.md ] || FICHEIROS+=("$f"); done
if [ "$EXISTE" = 1 ]; then
  ALVO=$(gh release view "$TAG" -R "$REPO_PUBLICAR" --json targetCommitish --jq .targetCommitish)
  if [[ "$ALVO" =~ ^[0-9a-f]{40}$ ]]; then
    [ "$ALVO" = "$COMMIT" ] || falha "O rascunho $TAG é do commit $ALVO e esta app é do $COMMIT."
  elif [ "$ENSAIO" = 1 ]; then
    echo "O rascunho aponta para «${ALVO}»; passaria a apontar para $COMMIT."
  else
    gh release edit "$TAG" -R "$REPO_PUBLICAR" --target "$COMMIT"
  fi
  COMANDO=(gh release upload "$TAG" -R "$REPO_PUBLICAR" "${FICHEIROS[@]}")
else
  COMANDO=(gh release create "$TAG" -R "$REPO_PUBLICAR" --target "$COMMIT" --draft --title "JOCA STUDIO $VERSAO" --notes-file "$SAIDA/notas.md" "${FICHEIROS[@]}")
fi
if [ "$ENSAIO" = 1 ]; then
  diz "Ensaio: não se cria nada. Comando:"; printf ' %q' "${COMANDO[@]}"; echo
else
  "${COMANDO[@]}"
  diz "Rascunho com o Mac e o APK: https://github.com/$REPO_PUBLICAR/releases/tag/$TAG"
fi
publicar_se_completa
echo "Windows: compila lá com JOCA_VERSAO=$VERSAO e junta com: $0 $VERSAO --anexar <exe> latest.yml <exe>.blockmap"
echo "Linux (no Windows, pelo WSL): joca/scripts/compilar-linux.sh $VERSAO e junta com: $0 $VERSAO --anexar <AppImage> <deb> latest-linux.yml"
