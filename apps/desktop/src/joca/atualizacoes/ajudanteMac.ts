// Joca Studio — U-ATUAL: ajudante destacado que troca a app no Mac depois de ela fechar (bash 3.2).
// Os passos do `joca/scripts/atualizar-mac.sh`; se um falhar, repõe a anterior e abre-a. Entradas: JOCA_*
// (ambiente) e os argumentos da app (para reabrir). ATUALIZAR: se a app não fechar em 60 s, TERM e depois
// KILL só ao PID que ela passou (JOCA_PID).
export const AJUDANTE_MAC = `#!/bin/bash
set -u
PID="$JOCA_PID"; APP="$JOCA_APP"; NOVA="$JOCA_NOVA"; DE="$JOCA_DE"; PARA="$JOCA_PARA"
COPIAS="$JOCA_COPIAS"; DADOS="$JOCA_DADOS"; CASA="$JOCA_CASA"; ELECTRON_DADOS="$JOCA_ELECTRON_DADOS"
ARGS=("$@")
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
NOME="$(basename "$APP")"
ANTERIOR="$COPIAS/app-anterior"
TROCA="$COPIAS/app-anterior.a-trocar"
MANTER=10

diz() { printf '%s %s\\n' "$(date '+%H:%M:%S')" "$*"; }
registar() { printf '%s\\t%s\\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$COPIAS/registo.tsv"; }
desistir() { diz "FALHOU: $*"; registar "falhou v$PARA de=v$DE atualizador: $*"; passo_log erro "$*"; }
# Uma linha no atualizacoes.log da app (registo.ts): data, nível, mensagem, atributos.
passo_log() { printf '%s\\t%s\\t%s\\t\\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" "ajudante: $2" >> "$COPIAS/atualizacoes.log"; }
anuncia() { diz "$2"; passo_log "$1" "$2"; }
# Espera até $1 s que o PID que a app passou feche; nunca procura processos por nome.
espera_fechar() { for _ in $(seq 1 "$1"); do kill -0 "$PID" 2>/dev/null || return 0; sleep 1; done; ! kill -0 "$PID" 2>/dev/null; }
# A app e o servidor dela; ficam de fora as ferramentas que o Studio lança de ~/.joca-studio/tools.
a_correr() {
  ps -axo command= | awk -v exe="$APP/Contents/MacOS/" 'index($0, exe) == 1 && index($0, "/.joca-studio/tools/") == 0 { f = 1 } END { exit !f }'
}
pid_da_app() {
  ps -axo pid=,command= | while read -r p c; do
    case "$c" in "$APP/Contents/MacOS/"*) echo "$p"; break ;; esac
  done
}
reabrir() {
  local envs=() v
  for v in $JOCA_REABRIR_ENV; do envs+=(--env "$v=\${!v}"); done
  open -n \${envs[@]+"\${envs[@]}"} "$APP" --args \${ARGS[@]+"\${ARGS[@]}"} || return 1
  for _ in $(seq 1 60); do
    if a_correr; then diz "Aberta: $APP (pid $(pid_da_app))"; return 0; fi
    sleep 1
  done
  return 1
}
copiar_dados() {
  local destino="$1" base nome
  [ -d "$DADOS" ] || { diz "Não há dados em $DADOS"; return 1; }
  # Uma pasta da casa ligada a um disco que não está lá daria a cópia por boa sem ela.
  for nome in joca memoria skills assistentes; do
    if [ -L "$CASA/$nome" ] && [ ! -e "$CASA/$nome" ]; then
      RAZAO="$CASA/$nome é uma ligação para $(readlink "$CASA/$nome"), que não está disponível"
      diz "$RAZAO"; return 1
    fi
  done
  mkdir -p "$destino/userdata" "$destino/electron" || return 1
  # A cópia leva segredos: só o dono a lê.
  chmod 700 "$destino" || return 1
  rsync -a --exclude 'logs/' --exclude 'speech/' --exclude '*.sqlite' --exclude '*.sqlite-wal' \\
    --exclude '*.sqlite-shm' --exclude '*.sqlite-journal' "$DADOS/" "$destino/userdata/" || return 1
  for base in "$DADOS"/*.sqlite; do
    [ -e "$base" ] || continue
    sqlite3 "$base" ".backup '$destino/userdata/$(basename "$base")'" || return 1
    [ "$(sqlite3 "$destino/userdata/$(basename "$base")" 'pragma integrity_check;')" = "ok" ] || {
      diz "A cópia de $(basename "$base") não passou no integrity_check."; return 1; }
  done
  # As PASTAS_DA_CASA do copiaDados.ts: rotinas, memória, skills e assistentes.
  for nome in joca memoria skills assistentes; do
    [ -d "$CASA/$nome" ] || continue
    rsync -a "$CASA/$nome/" "$destino/$nome/" || return 1
  done
  if [ -d "$ELECTRON_DADOS" ]; then
    rsync -a --exclude 'Cache/' --exclude 'Code Cache/' --exclude 'GPUCache/' \\
      "$ELECTRON_DADOS/" "$destino/electron/" || return 1
  fi
  diz "Cópia dos dados: $destino ($(du -sh "$destino" | cut -f1))"
}
podar_copias() {
  local guardada velhas
  # A cópia que acompanha a app anterior nunca sai: é a que o atualizar-mac.sh --voltar repõe.
  guardada=$(cat "$ANTERIOR/dados.txt" 2>/dev/null || true)
  velhas=$(ls -1d "$COPIAS"/20* 2>/dev/null | sort | awk -v n="$MANTER" '{a[NR]=$0} END {for (i = 1; i <= NR - n; i++) print a[i]}')
  [ -z "$velhas" ] && return 0
  echo "$velhas" | while read -r d; do [ "$d" = "$guardada" ] || rm -rf "$d"; done
}
restaurar() {
  diz "A repor a app anterior"
  rm -rf "$APP"
  if mv "$TROCA/$NOME" "$APP"; then
    rm -rf "$TROCA"
    "$LSREGISTER" -f "$APP" >/dev/null 2>&1 || true
    reabrir || diz "A app anterior não abriu; abre-a à mão: $APP"
  else
    diz "Não consegui repor $APP; a app anterior está em $TROCA/$NOME"
  fi
}
passo() { diz "$*"; "$@" || { desistir "$*"; restaurar; exit 1; }; }

mkdir -p "$COPIAS"
anuncia info "Atualizar v$DE -> v$PARA em $APP; à espera que a app (pid $PID) feche"
if ! espera_fechar 60; then
  anuncia aviso "a app (pid $PID) não fechou em 60 s; a pedir TERM"
  kill -TERM "$PID" 2>/dev/null
  if ! espera_fechar 20; then
    anuncia aviso "a app (pid $PID) não fechou 20 s depois do TERM; a forçar com KILL"
    kill -KILL "$PID" 2>/dev/null
    if ! espera_fechar 10; then desistir "a app não fechou nem com TERM e KILL; nada mudou"; exit 1; fi
  fi
fi
anuncia info "a app (pid $PID) fechou"
for _ in $(seq 1 30); do a_correr || break; sleep 1; done
if a_correr; then desistir "processos da app ainda abertos 30 s depois; nada mudou"; reabrir; exit 1; fi

COPIA="$COPIAS/$(date '+%Y-%m-%d_%H%M%S')_v$DE"
copiar_dados "$COPIA" || { desistir "a cópia dos dados falhou\${RAZAO:+ ($RAZAO)}; nada mudou"; reabrir; exit 1; }

rm -rf "$TROCA"; mkdir -p "$TROCA"
diz "A guardar a app atual"
mv "$APP" "$TROCA/$NOME" || { desistir "não consegui mover a app atual; nada mudou"; reabrir; exit 1; }
# A cópia guardada não pode responder ao \`open -b\` no lugar da instalada.
"$LSREGISTER" -u "$TROCA/$NOME" >/dev/null 2>&1 || true
passo ditto "$NOVA" "$APP"
passo xattr -dr com.apple.quarantine "$APP"
# O build sai só com a assinatura do linker; sem a ad-hoc o macOS pode recusar abrir.
passo codesign --force --deep --sign - "$APP"
INSTALADA=$(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || echo "desconhecida")
if [ "$INSTALADA" != "$PARA" ]; then desistir "a app instalada diz v$INSTALADA, esperava v$PARA"; restaurar; exit 1; fi
"$LSREGISTER" -f "$APP" >/dev/null 2>&1 || true
diz "A abrir a v$PARA"
reabrir || { desistir "a v$PARA não abriu em 60 s"; restaurar; exit 1; }

rm -rf "$ANTERIOR"; mv "$TROCA" "$ANTERIOR"
printf '%s\\n' "$COPIA" > "$ANTERIOR/dados.txt"
registar "instalar v$PARA de=v$DE atualizador copia=$COPIA"
podar_copias
rm -rf "$(dirname "$NOVA")"
diz "Atualizado para v$PARA; a anterior está em $ANTERIOR/$NOME"
`;
