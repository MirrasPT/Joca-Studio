#!/usr/bin/env bash
# Passo 2 — como joca-studio, sem root. Node e pnpm na pasta dele, chave só de leitura do repo,
# clone, dependências e build do servidor e da interface web.
# Uso: sudo -iu joca-studio bash /home/joca-studio/vps-instalacao/20-instalar.sh [--ref <ramo-ou-tag>]
. "$(dirname "$0")/comum.sh"
exigir_utilizador
[ "${1:-}" = "--ref" ] && REPO_REF="$2"

diz "Node $NODE_VERSION em $JS_NODE_DIR"
if [ "$("$JS_NODE_DIR/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ]; then ok "já instalado"
else
  TMP="$(mktemp -d)"
  NOME="node-v$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSLo "$TMP/$NOME" "https://nodejs.org/dist/v$NODE_VERSION/$NOME"
  curl -fsSLo "$TMP/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
  (cd "$TMP" && grep " $NOME\$" SHASUMS256.txt | sha256sum -c -) || falha "o Node descarregado não bate com o SHASUMS256 oficial"
  rm -rf "$JS_NODE_DIR" && mkdir -p "$JS_NODE_DIR"
  tar -xJf "$TMP/$NOME" -C "$JS_NODE_DIR" --strip-components=1
  rm -rf "$TMP"
  ok "$("$JS_NODE_DIR/bin/node" -v)"
fi
usar_node

diz "pnpm $PNPM_VERSION"
if [ "$(pnpm -v 2>/dev/null)" = "$PNPM_VERSION" ]; then ok "já instalado"
else npm install -g "pnpm@$PNPM_VERSION" && ok "pnpm $(pnpm -v)"; fi

diz "Chave só de leitura do repo (deploy key)"
CHAVE="$HOME/.ssh/joca_studio_repo"
mkdir -p "$HOME/.ssh" && chmod 0700 "$HOME/.ssh"
if [ ! -f "$CHAVE" ]; then
  ssh-keygen -t ed25519 -N "" -C "joca-studio@vps (só leitura)" -f "$CHAVE" >/dev/null
fi
if ! grep -q "Host github-joca-studio" "$HOME/.ssh/config" 2>/dev/null; then
  cat >>"$HOME/.ssh/config" <<EOF
Host github-joca-studio
  HostName github.com
  User git
  IdentityFile $CHAVE
  IdentitiesOnly yes
EOF
  chmod 0600 "$HOME/.ssh/config"
fi
# Chaves publicadas pelo GitHub (api.github.com/meta), em vez de confiar na primeira ligação.
if ! grep -qs "^github.com " "$HOME/.ssh/known_hosts"; then
  curl -fsSL https://api.github.com/meta | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{for(const k of JSON.parse(d).ssh_keys)console.log("github.com "+k)})' >>"$HOME/.ssh/known_hosts"
fi
if ! git ls-remote "$REPO_SSH" HEAD >/dev/null 2>&1; then
  echo
  echo "Falta autorizar esta chave no GitHub (só leitura):"
  REPO_NOME="${REPO_SSH#*:}"
  echo "  github.com/${REPO_NOME%.git} → Settings → Deploy keys → Add deploy key"
  echo "  Título: VPS joca-studio · NÃO marcar «Allow write access» · Chave:"
  echo
  cat "$CHAVE.pub"
  echo
  falha "Depois de a adicionar, corre este script outra vez."
fi
ok "o GitHub aceita a chave"

diz "Código ($REPO_REF)"
if [ ! -d "$JS_REPO_DIR/.git" ]; then git clone "$REPO_SSH" "$JS_REPO_DIR"; fi
git -C "$JS_REPO_DIR" fetch --tags origin
git -C "$JS_REPO_DIR" checkout --detach "origin/$REPO_REF" 2>/dev/null || git -C "$JS_REPO_DIR" checkout --detach "$REPO_REF"
ok "$(git -C "$JS_REPO_DIR" log -1 --format='%h %s')"

diz "Dependências"
cd "$JS_REPO_DIR"
pnpm install --frozen-lockfile

diz "Build da interface web e do servidor"
vp run --filter @t3tools/web build
# O build:desktop do repo usa `--filter t3 build`; se esta versão não o tiver, usa o build:bundle do servidor.
vp run --filter t3 build || vp run --filter t3 build:bundle
[ -f apps/server/dist/bin.mjs ] || falha "não apareceu apps/server/dist/bin.mjs depois do build"
[ -f apps/server/dist/client/index.html ] || [ -f apps/web/dist/index.html ] || falha "não apareceu a interface web (apps/web/dist)"
ok "servidor e interface compilados"

diz "Pasta de dados"
mkdir -p "$JS_DATA" && chmod 0700 "$JS_DATA"
ok "$JS_DATA"

echo
echo "Seguinte (opcional): bash /home/joca-studio/vps-instalacao/30-ferramentas.sh   ·   depois, como root: bash 40-ligar.sh"
