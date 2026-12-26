#!/usr/bin/env bash
# Joca Studio — ensaio das atualizações no Mac, sem tocar na app instalada. Publica num servidor local
# (JOCA_ATUALIZACOES_URL), nunca no GitHub. Precisa de node, do `gh` (só leitura) e das dependências do
# repo; o `compilar` precisa também de pnpm e Rust no PATH.
#
# A cópia de ensaio não pode mexer na instalada, por isso cada app passa pelo `preparar`: identificador
# próprio, sem ligações t3code: nem http:, e sem as chamadas que mudam o sistema. A casa, os dados, o
# porta-chaves, a porta e a pasta do Chromium são dela.
#
#   ensaio.sh casa                      cria a casa de ensaio (porta-chaves próprio) e dois projetos
#   ensaio.sh trazer <versão>           descarrega essa versão publicada para <ensaio>/a<versão> e prepara-a
#   ensaio.sh compilar <versão>         compila-a deste checkout, prepara-a e põe-a no feed local
#   ensaio.sh feed <versão>             serve o feed (em primeiro plano) com essa versão como «latest»
#   ensaio.sh abrir <app>               abre a cópia preparada (porta 47773, depuração 47222)
#   ensaio.sh t3 <app> <args…>          o `t3` de dentro da app, sobre a casa de ensaio
#   ensaio.sh contar                    contagens da casa, para comparar antes e depois
#   ensaio.sh atualizar <versão>        procura, descarrega e instala pela ponte que o botão usa
#   ensaio.sh limpar                    desregista as cópias e apaga a pasta do ensaio (fecha-as antes)
#
# A pasta do ensaio é $ENSAIO (por omissão /private/tmp/joca-ensaio), sempre diretamente em /private/tmp.
# O `casa` só aceita uma pasta vazia e marca-a; o `limpar` só apaga uma pasta marcada.
#
# Passagem: casa · trazer 1.0.30 · compilar 1.1.0 · compilar 1.1.1 · feed 1.1.0 (noutro terminal) ·
# abrir "<ensaio>/a1.0.30/Joca Studio.app" · criar dados (t3 project add, t3 thread start, rotina e
# memória) · contar · atualizar 1.1.0 · contar · feed 1.1.1 · atualizar 1.1.1 · contar.
# O que aconteceu fica em <casa>/.joca-studio-copias/{ultima-atualizacao.log,registo.tsv}.
set -euo pipefail

AQUI="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$AQUI/../../.." && pwd)"
B="${ENSAIO:-/private/tmp/joca-ensaio}"
H="$B/h"
PORTA=47773
CDP=47222
PORTA_FEED=47800
ID=app.joca-os.studio.ensaio
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

falha() { echo "ERRO: $*" >&2; exit 1; }
# Há um rm -rf sobre $B: nada de «..», barras a mais nem pastas fora de /private/tmp.
[[ "$B" =~ ^/private/tmp/[A-Za-z0-9_][A-Za-z0-9._-]*$ ]] ||
  falha "ENSAIO tem de ser uma pasta diretamente em /private/tmp (recebi «${B}»)."
versao() { [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || falha "«$1» não é uma versão x.y.z."; }
# Só as variáveis que isolam a app: nada da sessão (tokens, configurações) passa para lá.
limpo() {
  env -i HOME="$H" USER="$USER" LOGNAME="$USER" SHELL=/bin/zsh TMPDIR="$B/tmp" LANG=pt_PT.UTF-8 \
    PATH=/usr/bin:/bin:/usr/sbin:/sbin T3CODE_HOME="$H/.joca-studio" "$@"
}

preparada() {
  [ "$(plutil -extract CFBundleIdentifier raw -o - "$1/Contents/Info.plist" 2>/dev/null)" = "$ID" ] ||
    falha "$1 não foi preparada para o ensaio."
}

preparar() {
  local app="$1/Joca Studio.app" plist="$1/Joca Studio.app/Contents/Info.plist"
  case "$app" in "$B"/*) ;; *) falha "Só se preparam cópias dentro de $B." ;; esac
  node "$AQUI/neutralizar.cjs" "$app/Contents/Resources/app.asar"
  plutil -replace CFBundleIdentifier -string "$ID" "$plist"
  plutil -remove CFBundleURLTypes "$plist" 2>/dev/null || true
  plutil -remove CFBundleDocumentTypes "$plist" 2>/dev/null || true
  xattr -cr "$app"
  codesign --force --deep --sign - "$app"
}

casa() {
  local chaves="$H/Library/Keychains/login.keychain-db" nome
  [ -z "$(ls -A "$B" 2>/dev/null)" ] || falha "A pasta $B já existe e não está vazia."
  mkdir -p "$H/Library/Keychains" "$H/Library/Preferences" "$B/tmp" "$B/projetos"
  touch "$B/.ensaio-joca"
  # Porta-chaves da casa de ensaio: sem ele o macOS pergunta onde está, ou a app pede o verdadeiro.
  limpo security create-keychain -p ensaio "$chaves"
  limpo security set-keychain-settings "$chaves"
  limpo security list-keychains -d user -s "$chaves"
  limpo security default-keychain -d user -s "$chaves"
  # -A: qualquer versão da cópia o lê, sem janelas a pedir autorização.
  limpo security add-generic-password -s "t3code Safe Storage" -a "t3code Key" \
    -w "$(openssl rand -base64 16)" -A "$chaves"
  for nome in alfa beta; do
    git init -q "$B/projetos/$nome"
    echo "# $nome" >"$B/projetos/$nome/README.md"
    git -C "$B/projetos/$nome" add README.md
    git -C "$B/projetos/$nome" -c user.name=Ensaio -c user.email=ensaio@example.test commit -qm inicial
  done
}

trazer() {
  local v="$1" dir="$B/a$1"
  versao "$v"
  mkdir -p "$B/descargas" "$dir"
  gh release download "v$v" -R MirrasPT/joca-studio-versoes -D "$B/descargas" --clobber \
    -p "Joca-Studio-$v-mac-arm64.zip" -p "Joca-Studio-$v-mac-arm64.zip.sha256"
  [ "$(shasum -a 256 "$B/descargas/Joca-Studio-$v-mac-arm64.zip" | cut -d' ' -f1)" = \
    "$(cut -d' ' -f1 "$B/descargas/Joca-Studio-$v-mac-arm64.zip.sha256")" ] || falha "O zip não bate com o .sha256."
  ditto -x -k "$B/descargas/Joca-Studio-$v-mac-arm64.zip" "$dir"
  preparar "$dir"
}

compilar() {
  local v="$1" dir="$B/c$1" dmg="$REPO/release/Joca-Studio-$1-mac-arm64.dmg" zip
  versao "$v"
  (cd "$REPO" && JOCA_VERSAO="$v" TMPDIR="$B/tmp" pnpm run dist:desktop:dmg:arm64)
  mkdir -p "$B/mnt" "$dir" "$B/feed"
  hdiutil attach -nobrowse -readonly -mountpoint "$B/mnt" "$dmg" >/dev/null
  ditto "$B/mnt/Joca Studio.app" "$dir/Joca Studio.app"
  hdiutil detach "$B/mnt" >/dev/null
  preparar "$dir"
  rm -rf "$B/feed/$v"
  mkdir -p "$B/feed/$v"
  zip="$B/feed/$v/Joca-Studio-$v-mac-arm64.zip"
  ditto -c -k --keepParent "$dir/Joca Studio.app" "$zip"
  shasum -a 256 "$zip" | cut -d' ' -f1 >"$zip.sha256"
  rm -rf "$dir"
}

feed() {
  versao "$1"
  [ -d "$B/feed/$1" ] || falha "Não há $1 no feed: corre antes o compilar."
  echo "$1" >"$B/feed/latest.txt"
  lsof -nP -iTCP:$PORTA_FEED -sTCP:LISTEN >/dev/null 2>&1 && { echo "O feed já corre; «latest» passou a $1."; return; }
  exec node "$AQUI/feed.cjs" "$B/feed" "$PORTA_FEED"
}

abrir() {
  local app="$1"
  case "$app" in "$B"/*) ;; *) falha "Só se abrem cópias de $B." ;; esac
  preparada "$app"
  lsof -nP -iTCP:$PORTA -sTCP:LISTEN >/dev/null 2>&1 && falha "A porta $PORTA está ocupada."
  limpo T3CODE_PORT=$PORTA JOCA_ATUALIZACOES_URL="http://127.0.0.1:$PORTA_FEED/releases/latest" \
    "$app/Contents/MacOS/Joca Studio" --use-mock-keychain --user-data-dir="$H/chromium" \
    --remote-debugging-port=$CDP >>"$B/app.log" 2>&1 &
  echo "aberta, pid $!"
}

t3() {
  local app="$1"
  shift
  preparada "$app"
  (cd "$B/projetos" && limpo ELECTRON_RUN_AS_NODE=1 "$app/Contents/MacOS/Joca Studio" \
    "$app/Contents/Resources/app.asar/apps/server/dist/bin.mjs" "$@")
}

contar() {
  local d="$H/.joca-studio" db="file:$H/.joca-studio/userdata/statev2.sqlite?mode=ro" f
  q() { sqlite3 "$db" "$1" 2>/dev/null || echo "?"; }
  echo "projetos: $(q "select count(*) from projection_projects where deleted_at is null")"
  echo "chats: $(q "select count(*) from orchestration_v2_projection_threads")"
  echo "mensagens: $(q "select count(*) from orchestration_v2_projection_messages")"
  echo "rotinas: $(q "select count(*) from scheduled_tasks")"
  for f in "$d"/joca/memoria/*.md; do
    [ -e "$f" ] && echo "memória: $(basename "$f") $(shasum -a 256 "$f" | cut -c1-12)"
  done
  for f in settings.json client-settings.json desktop-settings.json; do
    [ -e "$d/userdata/$f" ] && echo "definições: $f $(shasum -a 256 "$d/userdata/$f" | cut -c1-12)"
  done
  echo "computador: $(cat "$d/userdata/environment-id")"
}

limpar() {
  [ -f "$B/.ensaio-joca" ] || falha "$B não foi criada pelo «casa»: não a apago."
  lsof -nP -iTCP:$PORTA -sTCP:LISTEN >/dev/null 2>&1 && falha "A cópia de ensaio ainda está aberta."
  find "$B" -name "*.app" -prune -exec "$LSREGISTER" -u {} \; 2>/dev/null || true
  rm -rf "$B"
}

cmd="${1:-}"
[ $# -gt 0 ] && shift
case "$cmd" in
  casa) casa ;;
  trazer | compilar | feed | abrir) "$cmd" "${1:?falta o argumento}" ;;
  t3) t3 "$@" ;;
  contar) contar ;;
  atualizar) node "$AQUI/atualizar.mjs" "${1:?falta a versão}" "$CDP" "$B" ;;
  limpar) limpar ;;
  *) sed -n '2,26p' "$0" ;;
esac
