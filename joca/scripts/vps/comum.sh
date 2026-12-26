# Funções partilhadas pelos scripts da VPS. Lido com `. ./comum.sh`.
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

diz() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
ok() { printf '\033[32m  ok\033[0m %s\n' "$*"; }
falha() { printf '\033[31mERRO:\033[0m %s\n' "$*" >&2; exit 1; }

# shellcheck source=vps.env
. "$AQUI/vps.env"
[ -f "$AQUI/vps.local.env" ] ||
  falha "Falta o ficheiro $AQUI/vps.local.env: copia o vps.local.env.example com esse nome e preenche os endereços."
# shellcheck source=vps.local.env.example
. "$AQUI/vps.local.env"
[ -n "${JS_HOST:-}" ] || falha "Falta JS_HOST no $AQUI/vps.local.env."
[ -n "${REPO_SSH:-}" ] || falha "Falta REPO_SSH no $AQUI/vps.local.env."

# Passo irreversível: só avança com «SIM» escrito à mão.
confirmar() {
  printf '\n\033[1;31m[confirmar]\033[0m %s\nEscreve SIM para avançar (outra coisa salta este passo): ' "$*"
  local resposta
  read -r resposta
  [ "$resposta" = "SIM" ]
}

exigir_root() { [ "$(id -u)" = 0 ] || falha "Corre como root (sudo -i)."; }
exigir_utilizador() {
  [ "$(id -un)" = "$JS_USER" ] || falha "Corre como $JS_USER: sudo -iu $JS_USER bash $0"
}

usar_node() { export PATH="$JS_NODE_DIR/bin:$JS_REPO_DIR/node_modules/.bin:$PATH"; }
