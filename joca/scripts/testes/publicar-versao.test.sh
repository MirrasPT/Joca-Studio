#!/usr/bin/env bash
# Testa o publicar-versao.sh com um gh falso: nunca chama o gh verdadeiro nem a rede.
# Uso: bash joca/scripts/testes/publicar-versao.test.sh   (sai 0 só se todos passarem)
#
# Corre no Mac: o caminho de criar usa o ditto e o defaults verdadeiros e um hdiutil a fingir.
set -uo pipefail

AQUI="$(cd "$(dirname "$0")" && pwd)"
ORIGINAL="$AQUI/../publicar-versao.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Cópia numa árvore falsa: o PATH que o script monta ($REPO/node_modules/.bin, ~/.cache/…) fica vazio,
# por isso o gh falso é o primeiro. Sem configuração nem token, um gh verdadeiro também não teria conta.
mkdir -p "$TMP/repo/joca/scripts" "$TMP/repo/packages/shared/src" "$TMP/bin" "$TMP/home" "$TMP/gh-config" \
  "$TMP/tmpd" "$TMP/w"
PUB="$TMP/repo/joca/scripts/publicar-versao.sh"
cp "$ORIGINAL" "$PUB"
cp "$AQUI/../node-da-casa.sh" "$TMP/repo/joca/scripts/"
# O endereço das versões é o verdadeiro: o gh falso só conhece o repo novo e o da ponte, escritos à mão.
cp "$AQUI/../../../packages/shared/src/jocaVersoes.ts" "$TMP/repo/packages/shared/src/"
# O lançamento do áudio: o que o gh falso responde sai das somas verdadeiras.
mkdir -p "$TMP/repo/packages/audio-cpp/src"
cp "$AQUI/../../../packages/audio-cpp/SHA256SUMS" "$TMP/repo/packages/audio-cpp/"
cp "$AQUI/../../../packages/audio-cpp/src/runtime.ts" "$TMP/repo/packages/audio-cpp/src/"
{ echo true; tr -d '\r' < "$TMP/repo/packages/audio-cpp/SHA256SUMS" | awk '{print "sha256:" $1 " " $2}'; } \
  > "$TMP/audio.certo"
NOVO="MirrasPT/Joca-Studio"
ANTIGO="MirrasPT/joca-studio-versoes"
LOG="$TMP/gh.log"
TODAS="$TMP/todas.log"
: > "$TODAS"

cat > "$TMP/bin/gh" <<'GH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FALSO_GH_LOG"
# Na ponte, $FALSO_PONTE é a release do repo antigo: não existe enquanto a pasta estiver vazia.
antigo=MirrasPT/joca-studio-versoes
case "$1 ${2:-}" in
  "api repos/MirrasPT/Joca-Studio" | "api repos/$antigo") echo false ;;
  "api repos/MirrasPT/Joca-Studio/commits/"*)
    case " ${FALSO_NO_REPO:-} " in *" ${2##*/} "*) echo "${2##*/}" ;; *) echo '{"status":"422"}'; exit 1 ;; esac ;;
  "api repos/MirrasPT/Joca-Studio/releases/latest") echo v1.0.8 ;;
  "api repos/MirrasPT/Joca-Studio/releases/tags/audio-"*)
    [ -f "$FALSO_AUDIO" ] || { echo '{"status":"404"}'; exit 1; }
    cat "$FALSO_AUDIO" ;;
  "api repos/$antigo/releases/latest") echo v1.0.30 ;;
  "release view")
    if [ "${5:-}" = "$antigo" ]; then
      [ -n "$(ls "$FALSO_PONTE")" ] || exit 1
      echo "${FALSO_PONTE_RASCUNHO:-true}"
      case " $* " in *assets*) ls "$FALSO_PONTE" ;; esac
      exit 0
    fi
    case " $* " in
      *" --json body "*) echo "Notas da versão." ;;
      *" --json targetCommitish "*) echo "${FALSO_ALVO:-}" ;;
      *" --json "*)
        echo "${FALSO_RASCUNHO:-true}"
        case " $* " in *assets*) for n in ${FALSO_ASSETS:-}; do echo "$n"; done ;; esac ;;
    esac
    exit "${FALSO_VIEW_SAIDA:-0}" ;;
  "release download")
    repo="$5" dest="" pat=""
    while [ $# -gt 0 ]; do [ "$1" = -D ] && dest="$2"; [ "$1" = -p ] && pat="$2"; shift; done
    if [ "$repo" = "$antigo" ]; then cp "$FALSO_PONTE/$pat" "$dest/"
    elif [ -z "$pat" ]; then cp "$FALSO_ORIGEM"/* "$dest/"
    else printf 'version: %s\npath: Joca-Studio-%s\n' "$FALSO_LATEST_VERSAO" "$FALSO_LATEST_VERSAO" > "$dest/$pat"; fi ;;
  "release create" | "release upload")
    if [ "${5:-}" = "$antigo" ]; then
      shift 5
      anterior=""
      for f in "$@"; do
        [ -f "$f" ] && [ "$anterior" != --notes-file ] && cp "$f" "$FALSO_PONTE/"
        anterior="$f"
      done
    fi ;;
  "release edit") ;;
  *) echo "gh falso: chamada inesperada: $*" >&2; exit 99 ;;
esac
GH
chmod +x "$TMP/bin/gh"

[ "$(PATH="$TMP/bin:$PATH" command -v gh)" = "$TMP/bin/gh" ] ||
  { echo "ERRO: o gh falso não ficou à frente no PATH; não corro nada." >&2; exit 1; }

B="Joca-Studio-1.0.9"
MAC_APK="$B-mac-arm64.zip $B-mac-arm64.zip.sha256 $B-mac-arm64.dmg $B-mac-arm64.dmg.sha256 $B-android-arm64.apk $B-android-arm64.apk.sha256"
WINDOWS="$B-win-x64.exe $B-win-x64.exe.sha256 $B-win-x64.exe.blockmap latest.yml"
LINUX="Joca-Studio-x86_64.AppImage Joca-Studio-x86_64.AppImage.sha256 $B-linux-amd64.deb $B-linux-amd64.deb.sha256 latest-linux.yml"
TODOS="$MAC_APK $WINDOWS $LINUX"
EDIT="release edit v1.0.9 -R $NOVO --draft=false --latest"

# instalador <ficheiro> <nome do repo>: um falso no formato verdadeiro, com o endereço onde a app o leva.
instalador() {
  local saida="$1" repo="$2" d="$TMP/pacote"
  rm -rf "$d"; mkdir -p "$d/resources" "$d/assets" "$d/Joca Studio.app/Contents/Resources" "$d/opt/Joca/resources"
  printf 'owner: MirrasPT\nrepo: %s\nprovider: github\n' "$repo" |
    tee "$d/resources/app-update.yml" "$d/opt/Joca/resources/app-update.yml" \
      "$d/Joca Studio.app/Contents/Resources/app-update.yml" >/dev/null
  printf '{"extra":{"jocaAtualizacoesUrl":"https://api.github.com/repos/MirrasPT/%s/releases/latest"}}' "$repo" \
    > "$d/assets/app.config"
  rm -f "$saida"
  case "$saida" in
    *.zip) (cd "$d" && zip -qr "$saida" "Joca Studio.app") ;;
    *.apk) (cd "$d" && zip -qr "$saida" assets) ;;
    *.exe) bsdtar --format=7zip -cf "$d/app.7z" -C "$d" resources/app-update.yml
      { printf 'NSIS falso\n'; cat "$d/app.7z"; } > "$saida" ;;
    *.deb) bsdtar -cJf "$d/data.tar.xz" -C "$d" opt
      bsdtar --format=arbsd -cf "$saida" -C "$d" data.tar.xz ;;
  esac
}

# manifesto <yml> <versão> <ficheiros…>: um latest*.yml no formato do electron-builder.
manifesto() {
  local yml="$1" versao="$2" f
  shift 2
  {
    printf 'version: %s\nfiles:\n' "$versao"
    for f in "$@"; do
      printf '  - url: %s\n    sha512: %s\n    size: 1\n' "${f##*/}" \
        "$(openssl dgst -sha512 -binary "$f" | openssl base64 -A)"
    done
    printf "path: %s\nreleaseDate: '2026-01-01T00:00:00.000Z'\n" "${1##*/}"
  } > "$yml"
}

# Ficheiros do Windows (falsos) com os nomes certos.
instalador "$TMP/w/$B-win-x64.exe" Joca-Studio
printf 'blockmap falso\n' > "$TMP/w/$B-win-x64.exe.blockmap"
manifesto "$TMP/w/latest.yml" 1.0.9 "$TMP/w/$B-win-x64.exe"
# O Windows escreve com CRLF.
sed -i '' $'s/$/\r/' "$TMP/w/latest.yml"
mkdir -p "$TMP/w-velho"
printf 'version: 1.0.8\npath: Joca-Studio-1.0.8-win-x64.exe\n' > "$TMP/w-velho/latest.yml"
# Ficheiros do Linux (falsos).
printf 'appimage falso\n' > "$TMP/w/Joca-Studio-x86_64.AppImage"
instalador "$TMP/w/$B-linux-amd64.deb" Joca-Studio
manifesto "$TMP/w/latest-linux.yml" 1.0.9 "$TMP/w/Joca-Studio-x86_64.AppImage" "$TMP/w/$B-linux-amd64.deb"
printf 'version: 1.0.8\n' > "$TMP/w-velho/latest-linux.yml"

# O checkout: a app é do commit FEITO, e o ramo já vai num mais à frente.
printf 'release/\n' > "$TMP/repo/.gitignore"
g() { git -C "$TMP/repo" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"; }
g init -q; g add -A; g commit -qm um; FEITO=$(g rev-parse HEAD)
g commit -q --allow-empty -m dois; PONTA=$(g rev-parse HEAD)

cat > "$TMP/bin/hdiutil" <<'HD'
#!/usr/bin/env bash
[ "$1" = attach ] || exit 0
while [ $# -gt 0 ]; do [ "$1" = -mountpoint ] && cp -R "$FALSO_APP/Joca Studio.app" "$2/"; shift; done
HD
chmod +x "$TMP/bin/hdiutil"
# app_mac <commit escrito na app>
app_mac() {
  local c="$TMP/app/Joca Studio.app/Contents"
  rm -rf "$TMP/app"; mkdir -p "$c/Resources" "$TMP/repo/release"
  printf 'owner: MirrasPT\nrepo: Joca-Studio\nprovider: github\n' > "$c/Resources/app-update.yml"
  printf '\0\1{"name":"t3code","t3codeCommitHash":"%s"}\0' "$1" > "$c/Resources/app.asar"
  defaults write "$c/Info.plist" CFBundleShortVersionString 1.0.9
  printf 'dmg falso\n' > "$TMP/repo/release/$B-mac-arm64.dmg"
}
app_mac "${FEITO:0:12}"

# correr <assets> <versão do latest.yml remoto> <args…>; deixa SAIDA, CODIGO e o LOG desta corrida.
# A versão pedida ao script é a 1.0.9, ou a de $V.
correr() {
  local assets="$1" remoto="$2"
  shift 2
  : > "$LOG"
  SAIDA=$(env -u JOCA_ATUALIZACOES_URL -u GH_TOKEN -u GITHUB_TOKEN \
    HOME="$TMP/home" GH_CONFIG_DIR="$TMP/gh-config" TMPDIR="$TMP/tmpd" PATH="$TMP/bin:$PATH" \
    FALSO_GH_LOG="$LOG" FALSO_ASSETS="$assets" FALSO_LATEST_VERSAO="$remoto" \
    FALSO_ORIGEM="${ORIGEM:-}" FALSO_PONTE="$TMP/ponte" FALSO_APP="$TMP/app" \
    FALSO_ALVO="${ALVO-$FEITO}" FALSO_NO_REPO="${NO_REPO-$FEITO}" FALSO_AUDIO="${AUDIO-$TMP/audio.certo}" \
    ${EXTRA:+$EXTRA} bash "$PUB" "${V:-1.0.9}" "$@" 2>&1)
  CODIGO=$?
  cat "$LOG" >> "$TODAS"
}

FALHAS=0
verifica() {
  if eval "$2"; then echo "ok    $1"; else
    echo "FALHA $1"; echo "      saída (exit $CODIGO):"; sed 's/^/      | /' <<<"$SAIDA"
    echo "      chamadas ao gh:"; sed 's/^/      > /' "$LOG"
    FALHAS=$((FALHAS + 1))
  fi
}
edits() { grep -c '^release edit' "$LOG"; }
lista_em_falta() {
  local n
  for n in "$@"; do grep -qxF "  $n" <<<"$SAIDA" || return 1; done
}

echo "(a) só os 6 do Mac e do APK"
EXTRA="" correr "$MAC_APK" 1.0.9 --publicar-se-completa
verifica "sai 0" '[ "$CODIGO" = 0 ]'
verifica "nenhum release edit" '[ "$(edits)" = 0 ]'
verifica "lista os 4 do Windows e os 5 do Linux em falta" 'lista_em_falta $WINDOWS $LINUX'
verifica "diz que fica em rascunho" 'grep -q "fica em rascunho" <<<"$SAIDA"'

echo "(b) os 15, por --publicar-se-completa"
EXTRA="" correr "$TODOS" 1.0.9 --publicar-se-completa
verifica "sai 0" '[ "$CODIGO" = 0 ]'
verifica "exatamente um edit, com --draft=false --latest" '[ "$(edits)" = 1 ] && grep -qxF "$EDIT" "$LOG"'
verifica "a publicação normal só fala com o repo novo" '! grep -qF "$ANTIGO" "$LOG"'

echo "(b) os 15, por --anexar <exe> latest.yml <blockmap>"
EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w/$B-win-x64.exe" "$TMP/w/latest.yml" "$TMP/w/$B-win-x64.exe.blockmap"
verifica "sai 0" '[ "$CODIGO" = 0 ]'
verifica "envia o exe, o sha256, o latest.yml e o blockmap" \
  'grep "^release upload v1.0.9 -R $NOVO " "$LOG" | grep -F "$B-win-x64.exe.sha256" | grep -F latest.yml | grep -qF "$B-win-x64.exe.blockmap"'
verifica "exatamente um edit, depois do upload" \
  '[ "$(edits)" = 1 ] && [ "$(grep -n "^release upload" "$LOG" | cut -d: -f1)" -lt "$(grep -nxF "$EDIT" "$LOG" | cut -d: -f1)" ]'
verifica "sha256 gerado só com o hash" 'grep -Eqx "[0-9a-f]{64}" "$TMP/w/$B-win-x64.exe.sha256"'
verifica "num rascunho, reenviar substitui" 'grep -q "^release upload v1.0.9 -R $NOVO --clobber " "$LOG"'
EXTRA="FALSO_RASCUNHO=false" correr "$TODOS" 1.0.9 --anexar "$TMP/w/$B-win-x64.exe" "$TMP/w/latest.yml"
verifica "numa release publicada não substitui nada" \
  'grep -q "^release upload v1.0.9 " "$LOG" && ! grep -q -- "--clobber" "$LOG"'

echo "(c) os 15, mas os latest*.yml da release dizem 1.0.8"
EXTRA="" correr "$TODOS" 1.0.8 --publicar-se-completa
verifica "sai ≠ 0" '[ "$CODIGO" != 0 ]'
verifica "nenhum release edit" '[ "$(edits)" = 0 ]'

echo "(d) --anexar com um latest.yml local de outra versão"
EXTRA="" correr "$MAC_APK" 1.0.9 --anexar "$TMP/w/$B-win-x64.exe" "$TMP/w-velho/latest.yml" "$TMP/w/$B-win-x64.exe.blockmap"
verifica "sai ≠ 0" '[ "$CODIGO" != 0 ]'
verifica "nenhum upload nem edit" '! grep -q "^release \(upload\|edit\)" "$LOG"'

echo "(k) sem o Linux fica em rascunho"
EXTRA="" correr "$MAC_APK $WINDOWS" 1.0.9 --publicar-se-completa
verifica "sai 0 sem edit" '[ "$CODIGO" = 0 ] && [ "$(edits)" = 0 ]'
verifica "lista os 5 do Linux em falta" 'lista_em_falta $LINUX'

echo "(l) --anexar <AppImage> <deb> latest-linux.yml"
EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w/Joca-Studio-x86_64.AppImage" "$TMP/w/$B-linux-amd64.deb" "$TMP/w/latest-linux.yml"
verifica "sai 0" '[ "$CODIGO" = 0 ]'
verifica "envia os 2 instaláveis, os 2 sha256 e o latest-linux.yml" \
  'grep "^release upload v1.0.9 " "$LOG" | grep -F "Joca-Studio-x86_64.AppImage.sha256" | grep -F "$B-linux-amd64.deb.sha256" | grep -qF latest-linux.yml'
verifica "confere os dois latest*.yml e publica" \
  'grep -q "^release download .*-p latest.yml " "$LOG" && grep -q "^release download .*-p latest-linux.yml " "$LOG" && [ "$(edits)" = 1 ]'

echo "(m) --anexar com um latest-linux.yml de outra versão"
EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w/Joca-Studio-x86_64.AppImage" "$TMP/w-velho/latest-linux.yml"
verifica "sai ≠ 0 sem upload nem edit" '[ "$CODIGO" != 0 ] && ! grep -q "^release \(upload\|edit\)" "$LOG"'

echo "(e) JOCA_ATUALIZACOES_URL definido"
EXTRA="JOCA_ATUALIZACOES_URL=http://127.0.0.1:1/teste.json" correr "$TODOS" 1.0.9 --publicar-se-completa
verifica "sai ≠ 0" '[ "$CODIGO" != 0 ]'
verifica "não chama o gh" '[ ! -s "$LOG" ]'

echo "(g) criar quando a release já existe"
EXTRA="" correr "$MAC_APK" 1.0.9 --sem-build
verifica "sai ≠ 0 e manda usar --anexar ou --publicar-se-completa" \
  '[ "$CODIGO" != 0 ] && grep -q "já existe; usa --anexar ou --publicar-se-completa" <<<"$SAIDA"'
verifica "nenhum create" '! grep -q "^release create" "$LOG"'

echo "(h) já publicada"
EXTRA="FALSO_RASCUNHO=false" correr "$TODOS" 1.0.9 --publicar-se-completa
verifica "sai 0 sem edit" '[ "$CODIGO" = 0 ] && [ "$(edits)" = 0 ]'

echo "(i) --ensaio com os 15"
EXTRA="" correr "$TODOS" 1.0.9 --publicar-se-completa --ensaio
verifica "sai 0 sem edit e mostra o comando" \
  '[ "$CODIGO" = 0 ] && [ "$(edits)" = 0 ] && grep -qF "gh release edit v1.0.9 -R $NOVO --draft=false --latest" <<<"$SAIDA"'

# Ponte: a release 1.1.0 publicada no repo novo. origem <pasta> [<instalável que aponta para o repo antigo>]
origem() {
  local dir="$1" mau="${2:-}" nome repo
  rm -rf "$dir"
  mkdir -p "$dir"
  for nome in $(sed 's/1[.]0[.]9/1.1.0/g' <<<"$TODOS"); do printf 'falso %s\n' "$nome" > "$dir/$nome"; done
  for nome in Joca-Studio-1.1.0-{mac-arm64.zip,win-x64.exe,android-arm64.apk,linux-amd64.deb}; do
    repo=Joca-Studio; [ "$nome" = "$mau" ] && repo=joca-studio-versoes
    instalador "$dir/$nome" "$repo"
  done
  manifesto "$dir/latest.yml" 1.1.0 "$dir/Joca-Studio-1.1.0-win-x64.exe"
  manifesto "$dir/latest-linux.yml" 1.1.0 "$dir/Joca-Studio-x86_64.AppImage" "$dir/Joca-Studio-1.1.0-linux-amd64.deb"
  for nome in "$dir"/*.{zip,dmg,exe,apk,AppImage,deb}; do
    shasum -a 256 "$nome" | cut -d' ' -f1 > "$nome.sha256"
  done
}
ponte_vazia() { rm -rf "$TMP/ponte"; mkdir -p "$TMP/ponte"; }
mexidas() { grep -c '^release \(create\|upload\|edit\)' "$LOG"; }
origem "$TMP/origem"
EDIT_PONTE="release edit v1.1.0 -R $ANTIGO --draft=false --latest"

echo "(n) --ponte 1.1.0 copia a release publicada para o repo antigo"
ponte_vazia
V=1.1.0 ORIGEM="$TMP/origem" EXTRA="FALSO_RASCUNHO=false" correr "" 1.1.0 --ponte
verifica "sai 0" '[ "$CODIGO" = 0 ]'
verifica "descarrega do novo" 'grep -q "^release download v1.1.0 -R $NOVO " "$LOG"'
verifica "cria o rascunho no antigo e publica-o como latest" \
  'grep -q "^release create v1.1.0 -R $ANTIGO --draft " "$LOG" && grep -qxF "$EDIT_PONTE" "$LOG"'
verifica "os 15 ficheiros chegam iguais byte a byte" 'diff -r "$TMP/origem" "$TMP/ponte" >/dev/null'
verifica "nada se altera no repo novo" '! grep -q "^release \(create\|upload\|edit\) v1.1.0 -R $NOVO " "$LOG"'

echo "(o) --ponte com um rascunho que ficou a meio"
ponte_vazia
printf 'meio\n' > "$TMP/ponte/latest.yml"
V=1.1.0 ORIGEM="$TMP/origem" EXTRA="FALSO_RASCUNHO=false" correr "" 1.1.0 --ponte
verifica "reenvia com --clobber, sem novo create, e publica" \
  '[ "$CODIGO" = 0 ] && grep -q "^release upload v1.1.0 -R $ANTIGO --clobber " "$LOG" && ! grep -q "^release create" "$LOG" && grep -qxF "$EDIT_PONTE" "$LOG"'

echo "(p) --ponte 1.1.1 é recusada"
ponte_vazia
V=1.1.1 ORIGEM="$TMP/origem" EXTRA="FALSO_RASCUNHO=false" correr "" 1.1.1 --ponte
verifica "sai ≠ 0 sem chamar o gh" '[ "$CODIGO" != 0 ] && [ ! -s "$LOG" ]'

echo "(q) --ponte com um instalável que procura noutro repo"
for mau in Joca-Studio-1.1.0-{mac-arm64.zip,win-x64.exe,android-arm64.apk,linux-amd64.deb}; do
  origem "$TMP/origem-errada" "$mau"
  ponte_vazia
  V=1.1.0 ORIGEM="$TMP/origem-errada" EXTRA="FALSO_RASCUNHO=false" correr "" 1.1.0 --ponte
  verifica "$mau: sai ≠ 0 sem criar nem publicar" \
    '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && grep -qF "$mau não procura versões" <<<"$SAIDA"'
done

echo "(u) --ponte com um .sha256 que não bate"
origem "$TMP/origem-errada"
printf '%064d\n' 0 > "$TMP/origem-errada/Joca-Studio-1.1.0-mac-arm64.dmg.sha256"
ponte_vazia
V=1.1.0 ORIGEM="$TMP/origem-errada" EXTRA="FALSO_RASCUNHO=false" correr "" 1.1.0 --ponte
verifica "sai ≠ 0 sem criar nem publicar" \
  '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && grep -q "não bate com o .sha256" <<<"$SAIDA"'

echo "(v) --anexar um instalável compilado para o repo antigo"
mkdir -p "$TMP/w-antigo"
for nome in "$B-win-x64.exe" "$B-linux-amd64.deb" "$B-android-arm64.apk"; do
  instalador "$TMP/w-antigo/$nome" joca-studio-versoes
  EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w-antigo/$nome"
  verifica "$nome: sai ≠ 0 sem upload nem edit" \
    '[ "$CODIGO" != 0 ] && ! grep -q "^release \(upload\|edit\)" "$LOG" && grep -q "não procura versões" <<<"$SAIDA"'
done

echo "(z) --anexar um .sha256 passado à mão"
printf 'soma inventada\n' > "$TMP/w-antigo/$B-win-x64.exe.sha256"
EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w-antigo/$B-win-x64.exe.sha256"
verifica "sai ≠ 0 sem upload nem edit" \
  '[ "$CODIGO" != 0 ] && ! grep -q "^release \(upload\|edit\)" "$LOG" && grep -q "sha256" <<<"$SAIDA"'

echo "(x) --anexar um AppImage que não é o do latest-linux.yml"
mkdir -p "$TMP/w-outro"
printf 'appimage de outro build\n' > "$TMP/w-outro/Joca-Studio-x86_64.AppImage"
EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w-outro/Joca-Studio-x86_64.AppImage" "$TMP/w/$B-linux-amd64.deb" "$TMP/w/latest-linux.yml"
verifica "sai ≠ 0 sem upload nem edit" \
  '[ "$CODIGO" != 0 ] && ! grep -q "^release \(upload\|edit\)" "$LOG" && grep -q "(sha512)" <<<"$SAIDA"'
EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w-outro/Joca-Studio-x86_64.AppImage"
verifica "sozinho, sem o latest-linux.yml: sai ≠ 0 sem upload nem edit" \
  '[ "$CODIGO" != 0 ] && ! grep -q "^release \(upload\|edit\)" "$LOG"'

EXTRA="" correr "$TODOS" 1.0.9 --anexar "$TMP/w-outro/Joca-Studio-x86_64.AppImage" "$TMP/w/Joca-Studio-x86_64.AppImage" "$TMP/w/$B-linux-amd64.deb" "$TMP/w/latest-linux.yml"
verifica "dois AppImage com o mesmo nome: sai ≠ 0 sem upload nem edit" \
  '[ "$CODIGO" != 0 ] && ! grep -q "^release \(upload\|edit\)" "$LOG" && grep -q "o mesmo nome" <<<"$SAIDA"'

echo "(y) --ponte com um AppImage que não é o do latest-linux.yml"
origem "$TMP/origem-errada"
printf 'appimage de outro build\n' > "$TMP/origem-errada/Joca-Studio-x86_64.AppImage"
shasum -a 256 "$TMP/origem-errada/Joca-Studio-x86_64.AppImage" | cut -d' ' -f1 > "$TMP/origem-errada/Joca-Studio-x86_64.AppImage.sha256"
ponte_vazia
V=1.1.0 ORIGEM="$TMP/origem-errada" EXTRA="FALSO_RASCUNHO=false" correr "" 1.1.0 --ponte
verifica "sai ≠ 0 sem criar nem publicar" \
  '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && grep -q "(sha512)" <<<"$SAIDA"'

echo "(r) --ponte antes de publicar no repo novo"
ponte_vazia
V=1.1.0 ORIGEM="$TMP/origem" EXTRA="FALSO_RASCUNHO=true" correr "" 1.1.0 --ponte
verifica "sai ≠ 0 sem descarregar nem criar" \
  '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && ! grep -q "^release download" "$LOG"'

echo "(s) --ponte --ensaio"
ponte_vazia
V=1.1.0 ORIGEM="$TMP/origem" EXTRA="FALSO_RASCUNHO=false" correr "" 1.1.0 --ponte --ensaio
verifica "sai 0, mostra o create e não mexe em nada" \
  '[ "$CODIGO" = 0 ] && [ "$(mexidas)" = 0 ] && grep -qF "gh release create v1.1.0 -R $ANTIGO --draft" <<<"$SAIDA"'

echo "(t) --ponte com a ponte já publicada"
printf 'ja\n' > "$TMP/ponte/latest.yml"
V=1.1.0 ORIGEM="$TMP/origem" EXTRA="FALSO_PONTE_RASCUNHO=false" correr "" 1.1.0 --ponte
verifica "sai 0 sem mexer em nada" '[ "$CODIGO" = 0 ] && [ "$(mexidas)" = 0 ]'

echo "(w) o repo das versões igual ao da ponte"
cp "$TMP/repo/packages/shared/src/jocaVersoes.ts" "$TMP/jocaVersoes.certo"
sed -i '' 's/^export const REPO_VERSOES_NOME = ".*";/export const REPO_VERSOES_NOME = "joca-studio-versoes";/' \
  "$TMP/repo/packages/shared/src/jocaVersoes.ts"
EXTRA="" correr "$TODOS" 1.0.9 --publicar-se-completa
verifica "sai ≠ 0 sem chamar o gh" '[ "$CODIGO" != 0 ] && [ ! -s "$LOG" ]'
cp "$TMP/jocaVersoes.certo" "$TMP/repo/packages/shared/src/jocaVersoes.ts"

echo "(j) criar com a app já feita: a tag vai para o commit dela, não para a ponta do ramo"
EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9 --sem-build
verifica "create com --target do commit compilado, em rascunho e sem --latest" \
  'grep -q "^release create v1.0.9 -R $NOVO --target $FEITO --draft " "$LOG" && ! grep "^release create" "$LOG" | grep -q -- "--latest"'
NO_REPO="$PONTA" EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9 --sem-build
verifica "commit fora do repo das versões: sai ≠ 0 e nada se cria" \
  '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && grep -q "não está em $NOVO" <<<"$SAIDA"'
app_mac unknown
EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9 --sem-build
verifica "app que não diz o commit: sai ≠ 0 e nada se cria" \
  '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && grep -q "não diz de que commit" <<<"$SAIDA"'
app_mac "${FEITO:0:12}"
NO_REPO="" EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9
verifica "com build, recusa antes de compilar" \
  '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && ! grep -q "Build do Mac" <<<"$SAIDA"'
echo mexido >> "$TMP/repo/.gitignore"
NO_REPO="$PONTA" EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9
verifica "com alterações por gravar, recusa antes de compilar" \
  '[ "$CODIGO" != 0 ] && grep -q "por gravar" <<<"$SAIDA" && ! grep -q "Build do Mac" <<<"$SAIDA"'
g checkout -q -- .gitignore

echo "(j4) o APK só se compila do commit da app"
# Um compilar-apk.sh a fingir, fora do git para a árvore continuar limpa; escreve em $TMP/apk.log.
APK_FALSO="$TMP/repo/joca/scripts/compilar-apk.sh"
printf '/joca/scripts/compilar-apk.sh\n' >> "$TMP/repo/.git/info/exclude"
cat > "$APK_FALSO" <<APK
#!/usr/bin/env bash
echo "\$1" >> "$TMP/apk.log"
printf 'apk falso\n' > "$TMP/apk.tmp"
d="$TMP/apk.d"; rm -rf "\$d"; mkdir -p "\$d/assets"
printf '{"extra":{"jocaAtualizacoesUrl":"https://api.github.com/repos/$NOVO/releases/latest"}}' > "\$d/assets/app.config"
(cd "\$d" && zip -qr "\$JOCA_APK_SAIDA/Joca-Studio-\$1-android-arm64.apk" assets)
echo "\$JOCA_APK_SAIDA/Joca-Studio-\$1-android-arm64.apk"
APK
chmod +x "$APK_FALSO"
rm -f "$TMP/apk.log"
EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9 --sem-build
verifica "checkout à frente da app: sai ≠ 0, sem APK e sem release" \
  '[ "$CODIGO" != 0 ] && [ ! -e "$TMP/apk.log" ] && [ "$(mexidas)" = 0 ] && grep -q "APK" <<<"$SAIDA"'
app_mac "${PONTA:0:12}"
echo mexido >> "$TMP/repo/.gitignore"
rm -f "$TMP/apk.log"
NO_REPO="$PONTA" EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9 --sem-build
verifica "alterações por gravar: sai ≠ 0, sem APK e sem release" \
  '[ "$CODIGO" != 0 ] && [ ! -e "$TMP/apk.log" ] && [ "$(mexidas)" = 0 ] && grep -q "por gravar" <<<"$SAIDA"'
g checkout -q -- .gitignore
rm -f "$TMP/apk.log"
NO_REPO="$PONTA" EXTRA="FALSO_VIEW_SAIDA=1" correr "" 1.0.9 --sem-build
verifica "checkout no commit da app: compila o APK e cria a release com ele" \
  '[ -e "$TMP/apk.log" ] && grep "^release create" "$LOG" | grep -q "android-arm64.apk"'
rm -f "$APK_FALSO"
app_mac "${FEITO:0:12}"

echo "(j2) --juntar a um rascunho"
ALVO=main EXTRA="" correr "" 1.0.9 --juntar --sem-build
verifica "um rascunho sem commit passa a ter o da app" \
  'grep -qxF "release edit v1.0.9 -R $NOVO --target $FEITO" "$LOG" && grep -q "^release upload v1.0.9 " "$LOG"'
ALVO="$PONTA" EXTRA="" correr "" 1.0.9 --juntar --sem-build
verifica "um rascunho de outro commit: sai ≠ 0 sem mexer" '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ]'

echo "(j3) publicar um rascunho completo que aponta para um ramo ou para um commit que não está lá"
ALVO=main EXTRA="" correr "$TODOS" 1.0.9 --publicar-se-completa
verifica "ramo: sai ≠ 0 sem publicar" '[ "$CODIGO" != 0 ] && [ "$(edits)" = 0 ]'
NO_REPO="" EXTRA="" correr "$TODOS" 1.0.9 --publicar-se-completa
verifica "commit em falta: sai ≠ 0 sem publicar" '[ "$CODIGO" != 0 ] && [ "$(edits)" = 0 ]'

echo "(av) sem o lançamento do áudio certo não se publica a 1.1.0"
TODOS_110=$(sed 's/1[.]0[.]9/1.1.0/g' <<<"$TODOS")
# recusa <nome> <mensagem> <args…>: sai ≠ 0 com essa mensagem, sem criar, enviar nem publicar.
recusa() {
  local nome="$1" msg="$2"
  shift 2
  V=1.1.0 ORIGEM="$TMP/origem" EXTRA="FALSO_RASCUNHO=false" correr "$TODOS_110" 1.1.0 "$@"
  verifica "$nome: sai ≠ 0 sem mexer em nada" \
    '[ "$CODIGO" != 0 ] && [ "$(mexidas)" = 0 ] && grep -qF -- "$msg" <<<"$SAIDA"'
}
V=1.1.0 EXTRA="" correr "$TODOS_110" 1.1.0 --publicar-se-completa
verifica "com o áudio certo publica a 1.1.0" '[ "$CODIGO" = 0 ] && [ "$(edits)" = 1 ]'
AUDIO="$TMP/nao-existe" recusa "sem lançamento do áudio" "Falta o lançamento do áudio" --publicar-se-completa
AUDIO="$TMP/nao-existe" recusa "sem lançamento, em --ensaio" "Falta o lançamento do áudio" --publicar-se-completa --ensaio
ponte_vazia
AUDIO="$TMP/nao-existe" recusa "sem lançamento, na --ponte" "Falta o lançamento do áudio" --ponte
sed 's/^sha256:f7dd/sha256:0000/' "$TMP/audio.certo" > "$TMP/audio.soma"
AUDIO="$TMP/audio.soma" recusa "soma que não bate" "voice-female-1.wav falta ou a soma não bate" --publicar-se-completa
grep -v 'espeak-ng-data' "$TMP/audio.certo" > "$TMP/audio.falta"
AUDIO="$TMP/audio.falta" recusa "ficheiro em falta" "espeak-ng-data.bin falta ou a soma não bate" --publicar-se-completa
sed '1s/true/false/' "$TMP/audio.certo" > "$TMP/audio.latest"
AUDIO="$TMP/audio.latest" recusa "áudio que podia ser «latest»" "não é um pré-lançamento" --publicar-se-completa

echo "(f) sem tokens no script nem nas chamadas"
verifica "nem GH_TOKEN, ghp_ ou auth token" '! grep -qE "GH_TOKEN|ghp_|auth token" "$ORIGINAL" "$TODAS"'

echo
if [ "$FALHAS" = 0 ]; then echo "Todos os testes passaram."; exit 0; fi
echo "$FALHAS verificação(ões) falharam."
exit 1
