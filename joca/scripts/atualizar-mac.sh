#!/usr/bin/env bash
# Joca Studio — atualiza a app instalada no Mac sem perder dados.
#
# Os dados (projetos, chats, definições) vivem fora da app: em ~/.joca-studio/userdata, os dos
# assistentes (rotinas, memória, skills) ao lado, em ~/.joca-studio/{joca,memoria,skills,assistentes}, e os do
# browser interno em ~/Library/Application Support/t3code-v2. Trocar a app em /Applications não
# lhes toca. Mesmo assim, antes de cada troca este script:
#   1. faz uma cópia consistente dos dados (sqlite3 .backup, com o WAL) para ~/.joca-studio-copias/;
#   2. guarda a app anterior, para voltar atrás com --voltar.
# A base de dados só avança (as migrações do T3 não se desfazem): voltar à app anterior exige
# também os dados da cópia, e o --voltar repõe os dois.
#
# Uso:
#   joca/scripts/atualizar-mac.sh               # build do .dmg a partir do checkout atual + instalar
#   joca/scripts/atualizar-mac.sh --sem-build   # instala o .dmg que já está em release/
#   joca/scripts/atualizar-mac.sh --dmg <ficheiro.dmg>
#   joca/scripts/atualizar-mac.sh --so-copia    # só a cópia dos dados (app fechada)
#   joca/scripts/atualizar-mac.sh --voltar      # repõe a app anterior e os dados guardados quando ela foi trocada
# Opções: --nao-abrir (não abre a app no fim).
#
# Nunca mata a app: pede-lhe para fechar e, se não fechar em 60 s, desiste sem mexer em nada.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
APP="${JOCA_STUDIO_APP:-/Applications/Joca Studio.app}"  # env só para testes
APP_ID="app.joca-os.studio"
EXEC="$APP/Contents/MacOS/Joca Studio"
CASA="$HOME/.joca-studio"
DADOS="$CASA/userdata"
PASTAS_DA_CASA="joca memoria skills assistentes"  # as mesmas do copiaDados.ts
ELECTRON_DADOS="$HOME/Library/Application Support/t3code-v2"
COPIAS="$HOME/.joca-studio-copias"
MANTER=10
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

. "$(dirname "$0")/node-da-casa.sh"
export RUSTUP_HOME="$HOME/.cache/joca-studio-t3-rust/rustup"
export CARGO_HOME="$HOME/.cache/joca-studio-t3-rust/cargo"
export PATH="$CARGO_HOME/bin:$PATH"

MODO="atualizar"; BUILD=1; DMG=""; ABRIR=1
while [ $# -gt 0 ]; do
  case "$1" in
    --sem-build) BUILD=0 ;;
    --dmg) BUILD=0; DMG="${2:?--dmg pede um ficheiro}"; shift ;;
    --so-copia) MODO="copia" ;;
    --voltar) MODO="voltar" ;;
    --nao-abrir) ABRIR=0 ;;
    -h|--help) sed -n '2,21p' "$0"; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 2 ;;
  esac
  shift
done

diz() { printf '\n== %s\n' "$*"; }
# A app e o servidor dela (que segura a base de dados). Ficam de fora as ferramentas em segundo plano
# que o Studio lança a partir de ~/.joca-studio/tools (ex.: agent-device, ppid 1): sobrevivem ao
# fecho e não tocam na base de dados.
a_correr() {
  ps -axo command= | awk -v exe="$EXEC" 'index($0, exe) == 1 && index($0, "/.joca-studio/tools/") == 0 { f = 1 } END { exit !f }'
}

fechar_app() {
  a_correr || return 0
  diz "A pedir ao Joca Studio para fechar"
  osascript -e "tell application id \"$APP_ID\" to quit" >/dev/null 2>&1 || true
  for _ in $(seq 1 60); do a_correr || return 0; sleep 1; done
  echo "O Joca Studio não fechou em 60 s (pode ter uma pergunta aberta). Fecha-o à mão e corre de novo." >&2
  exit 1
}

copiar_dados() {
  local destino="$1" base nome
  # Uma pasta da casa ligada a um disco que não está lá daria a cópia por boa sem ela.
  for nome in $PASTAS_DA_CASA; do
    if [ -L "$CASA/$nome" ] && [ ! -e "$CASA/$nome" ]; then
      echo "A pasta $CASA/$nome é uma ligação para $(readlink "$CASA/$nome"), que não está disponível. Liga esse disco e tenta de novo." >&2
      exit 1
    fi
  done
  mkdir -p "$destino/userdata" "$destino/electron"
  # Tudo menos registos e modelos de voz (logs/ e speech/ voltam a criar-se ou a descarregar-se).
  rsync -a --exclude 'logs/' --exclude 'speech/' --exclude '*.sqlite' --exclude '*.sqlite-wal' \
    --exclude '*.sqlite-shm' --exclude '*.sqlite-journal' "$DADOS/" "$destino/userdata/"
  for base in "$DADOS"/*.sqlite; do
    [ -e "$base" ] || continue
    sqlite3 "$base" ".backup '$destino/userdata/$(basename "$base")'"
    [ "$(sqlite3 "$destino/userdata/$(basename "$base")" 'pragma integrity_check;')" = "ok" ] || {
      echo "A cópia de $(basename "$base") não passou no integrity_check." >&2; exit 1; }
  done
  for nome in $PASTAS_DA_CASA; do
    [ ! -d "$CASA/$nome" ] || rsync -a "$CASA/$nome/" "$destino/$nome/"
  done
  [ -d "$ELECTRON_DADOS" ] && rsync -a --exclude 'Cache/' --exclude 'Code Cache/' --exclude 'GPUCache/' \
    "$ELECTRON_DADOS/" "$destino/electron/"
  echo "Cópia dos dados: $destino ($(du -sh "$destino" | cut -f1))"
}

podar_copias() {
  local velhas
  # O head do macOS não aceita contagens negativas: as mais antigas saem pelo awk.
  local guardada
  # A cópia que acompanha a app anterior nunca sai: é a que o --voltar repõe.
  guardada=$(cat "$COPIAS/app-anterior/dados.txt" 2>/dev/null || true)
  velhas=$(ls -1d "$COPIAS"/20* 2>/dev/null | sort | awk -v n="$MANTER" '{a[NR]=$0} END {for (i = 1; i <= NR - n; i++) print a[i]}')
  [ -z "$velhas" ] && return 0
  echo "$velhas" | while read -r d; do [ "$d" = "$guardada" ] || rm -rf "$d"; done
}

versao_instalada() {
  defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || echo "nenhuma"
}

registar() { mkdir -p "$COPIAS"; printf '%s\t%s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$COPIAS/registo.tsv"; }

assinar_e_registar() {
  # O build sai só com a assinatura do linker; sem a ad-hoc o macOS pode recusar abrir.
  codesign --force --deep --sign - "$APP"
  "$LSREGISTER" -f "$APP" >/dev/null 2>&1 || true
}

abrir() {
  [ "$ABRIR" = 1 ] || return 0
  open -b "$APP_ID"
  for _ in $(seq 1 20); do a_correr && { echo "Joca Studio aberto."; return 0; }; sleep 1; done
  echo "Aviso: a app não ficou aberta em 20 s; abre-a à mão e confirma." >&2
}

carimbo() { date '+%Y-%m-%d_%H%M%S'; }

# ---------- só cópia ----------
if [ "$MODO" = "copia" ]; then
  fechar_app
  d="$COPIAS/$(carimbo)_v$(versao_instalada)_manual"
  copiar_dados "$d"; registar "copia $d"; podar_copias; abrir; exit 0
fi

# ---------- voltar atrás ----------
if [ "$MODO" = "voltar" ]; then
  # Os dados certos são os da cópia feita quando esta app anterior foi substituída.
  ultima=$(cat "$COPIAS/app-anterior/dados.txt" 2>/dev/null || true)
  [ -n "$ultima" ] && [ -d "$ultima/userdata" ] && [ -d "$COPIAS/app-anterior/Joca Studio.app" ] || {
    echo "Não há app anterior ou cópia de dados em $COPIAS." >&2; exit 1; }
  fechar_app
  diz "A repor a app anterior e os dados de $ultima"
  # Guarda o estado atual antes de o substituir (nada se perde ao voltar atrás).
  agora="$COPIAS/$(carimbo)_v$(versao_instalada)_antes-de-voltar"
  copiar_dados "$agora"
  # Copia primeiro para o lado e só troca no fim: se o ditto falhar, a app instalada fica inteira.
  NOVA="$(dirname "$APP")/.Joca Studio.novo.app"
  rm -rf "$NOVA"
  ditto "$COPIAS/app-anterior/Joca Studio.app" "$NOVA"
  rm -rf "$APP" && mv "$NOVA" "$APP"
  # --delete: o que a versão nova criou não fica ao lado do reposto (logs/ e speech/ ficam, excluídos).
  rm -f "$DADOS"/*.sqlite-wal "$DADOS"/*.sqlite-shm
  rsync -a --delete --exclude 'logs/' --exclude 'speech/' "$ultima/userdata/" "$DADOS/"
  # Uma cópia antiga não traz estas pastas: as de agora ficam como estão.
  for nome in $PASTAS_DA_CASA; do
    [ -d "$ultima/$nome" ] || continue
    if [ -L "$CASA/$nome" ]; then
      echo "Aviso: $CASA/$nome é uma ligação para fora da pasta de dados; não lhe mexo. A cópia está em $ultima/$nome." >&2
      continue
    fi
    mkdir -p "$CASA/$nome"
    rsync -a --delete "$ultima/$nome/" "$CASA/$nome/"
  done
  if [ -d "$ultima/electron" ]; then
    rsync -a --delete --exclude 'Cache/' --exclude 'Code Cache/' --exclude 'GPUCache/' \
      "$ultima/electron/" "$ELECTRON_DADOS/"
  fi
  assinar_e_registar; registar "voltar app=$(versao_instalada) dados=$ultima"; abrir; exit 0
fi

# ---------- atualizar ----------
cd "$REPO"
COMMIT=$(git rev-parse --short HEAD)
SUJO=""; git diff --quiet HEAD -- apps packages scripts || SUJO="+alteracoes-locais"
# A versão nossa (JOCA_VERSAO, a mesma que o build usa); sem ela, a do T3 no package.json.
VERSAO="${JOCA_VERSAO:-$(node -p "require('./apps/desktop/package.json').version")}"

if [ "$BUILD" = 1 ]; then
  diz "Build do .dmg ($VERSAO, $COMMIT$SUJO)"
  inicio=$(date +%s)
  # Repõe dependências em falta ou mudadas por um merge (uma limpeza de disco já as apagou).
  pnpm install --frozen-lockfile
  pnpm run dist:desktop:dmg:arm64
  DMG="$REPO/release/Joca-Studio-$VERSAO-mac-arm64.dmg"
  [ -f "$DMG" ] && [ "$(stat -f %m "$DMG")" -ge "$inicio" ] || {
    echo "O build não produziu $DMG." >&2; exit 1; }
elif [ -z "$DMG" ]; then
  DMG="$REPO/release/Joca-Studio-$VERSAO-mac-arm64.dmg"
fi
[ -f "$DMG" ] || { echo "Não encontro o .dmg: $DMG" >&2; exit 1; }
# Só um build feito agora garante o commit; um .dmg já feito regista-se pela data.
if [ "$BUILD" = 1 ]; then ORIGEM="$COMMIT$SUJO"; else ORIGEM="dmg-de-$(date -r "$(stat -f %m "$DMG")" '+%Y-%m-%d_%H%M')"; fi

fechar_app

diz "Cópia dos dados antes de trocar a app"
COPIA="$COPIAS/$(carimbo)_v$(versao_instalada)"
copiar_dados "$COPIA"

diz "A instalar $(basename "$DMG")"
MNT=$(mktemp -d /tmp/joca-studio-dmg.XXXXXX)
trap 'hdiutil detach "$MNT" >/dev/null 2>&1 || true; rmdir "$MNT" 2>/dev/null || true' EXIT
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
[ -d "$MNT/Joca Studio.app" ] || { echo "O .dmg não tem «Joca Studio.app»." >&2; exit 1; }
NOVA="$(dirname "$APP")/.Joca Studio.novo.app"
rm -rf "$NOVA"
ditto "$MNT/Joca Studio.app" "$NOVA"
hdiutil detach "$MNT" >/dev/null; trap - EXIT; rmdir "$MNT" 2>/dev/null || true

if [ -d "$APP" ]; then
  rm -rf "$COPIAS/app-anterior"; mkdir -p "$COPIAS/app-anterior"
  mv "$APP" "$COPIAS/app-anterior/Joca Studio.app"
  printf '%s\n' "$COPIA" > "$COPIAS/app-anterior/dados.txt"
  # A cópia guardada não pode responder ao `open -b` no lugar da instalada.
  "$LSREGISTER" -u "$COPIAS/app-anterior/Joca Studio.app" >/dev/null 2>&1 || true
fi
mv "$NOVA" "$APP"
assinar_e_registar
registar "instalar v$VERSAO $ORIGEM dmg=$(basename "$DMG") copia=$COPIA"
podar_copias

diz "Instalado: Joca Studio $(versao_instalada) ($ORIGEM)"
abrir
