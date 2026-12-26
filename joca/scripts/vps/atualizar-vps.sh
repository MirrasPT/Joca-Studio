#!/usr/bin/env bash
# Atualizar o Joca Studio da VPS para outra versão. Como joca-studio; o reinício pede a palavra-passe (sudo).
# Faz cópia dos dados antes, e se o build ou o arranque falharem volta à versão anterior.
# Uso: sudo -iu joca-studio bash /home/joca-studio/vps-instalacao/atualizar-vps.sh <ramo-ou-tag>
. "$(dirname "$0")/comum.sh"
exigir_utilizador
usar_node
ALVO="${1:-}"; [ -n "$ALVO" ] || falha "diz a versão: atualizar-vps.sh <ramo-ou-tag>"
cd "$JS_REPO_DIR"
ANTES="$(git rev-parse HEAD)"

diz "Cópia dos dados"
COPIA="$JS_HOME/.joca-studio-copias/$(date +%F_%H%M%S)_$(git rev-parse --short HEAD)"
mkdir -p "$COPIA"
# sqlite3 .backup copia a base de dados de forma consistente mesmo com o servidor a correr.
for db in "$JS_DATA"/userdata/*.sqlite; do
  [ -f "$db" ] || continue
  # server-owner.sqlite é o trinco do servidor (vazio e sempre trancado): não tem dados.
  [ "$(basename "$db")" = server-owner.sqlite ] && continue
  if command -v sqlite3 >/dev/null; then sqlite3 "$db" ".timeout 30000" ".backup '$COPIA/$(basename "$db")'"
  else cp "$db" "$COPIA/"; fi
done
ok "$COPIA"

voltar() {
  echo "A voltar a $ANTES…"
  git checkout --detach "$ANTES" && pnpm install --frozen-lockfile && vp run --filter @t3tools/web build \
    && { vp run --filter t3 build || vp run --filter t3 build:bundle; } && sudo systemctl restart joca-studio
  falha "$1 (voltou à versão anterior; dados copiados em $COPIA)"
}

diz "Código: $ALVO"
git fetch --tags origin
git checkout --detach "origin/$ALVO" 2>/dev/null || git checkout --detach "$ALVO"
ok "$(git log -1 --format='%h %s')"

diz "Dependências e build"
pnpm install --frozen-lockfile || voltar "pnpm install falhou"
vp run --filter @t3tools/web build || voltar "build da interface falhou"
{ vp run --filter t3 build || vp run --filter t3 build:bundle; } || voltar "build do servidor falhou"

diz "Reiniciar (pede a palavra-passe do $JS_USER)"
sudo systemctl restart joca-studio
for i in $(seq 1 30); do curl -fsS -o /dev/null "http://$JS_HOST:$JS_PORT/" 2>/dev/null && break; sleep 1; done
curl -fsS -o /dev/null "http://$JS_HOST:$JS_PORT/" || voltar "o servidor não respondeu depois de reiniciar"
ok "a correr $(git log -1 --format=%h) em http://$JS_HOST:$JS_PORT"
