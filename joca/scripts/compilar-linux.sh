#!/usr/bin/env bash
# Joca Studio — compila a versão Linux (AppImage + deb, x64) no Ubuntu 24.04 do WSL, a partir do Windows.
#
# Uso (Git Bash, no Windows): joca/scripts/compilar-linux.sh <versão> [<commit>]
#   ex.: joca/scripts/compilar-linux.sh 1.0.22            (commit por omissão: o HEAD deste clone)
#
# - Porquê Ubuntu 24.04: o build recusa binários que peçam glibc acima da 2.39 (scripts/linux-glibc.ts).
#   O que sai daqui corre no 24.04 e nos Linux mais recentes (26.04 incluído); a VPS (glibc 2.42) não serve.
# - Na primeira vez instala o Ubuntu-24.04 no WSL e as ferramentas (apt, o Node e o pnpm do package.json,
#   Rust estável, ~10 min); nas seguintes só confirma que estão lá.
# - Compila numa cópia dentro do Ubuntu (/root/joca-build), clonada deste repo: em /mnt/c seria muito lento.
# - Saída em release/: Joca-Studio-x86_64.AppImage (sem versão no nome: o electron-updater só troca no
#   lugar um AppImage assim), Joca-Studio-<versão>-linux-amd64.deb e latest-linux.yml.
#   Juntam-se à release com: joca/scripts/publicar-versao.sh <versão> --anexar <os 3 ficheiros>
# - O registo do build vai para stderr; o stdout tem só os 3 caminhos, nas últimas linhas.
set -euo pipefail

DISTRO="Ubuntu-24.04"
PASTA="/root/joca-build"

falha() { echo "ERRO: $*" >&2; exit 1; }

if [ "${1:-}" = "--dentro" ]; then
  # ---------- dentro do Ubuntu, como root ----------
  VERSAO="$2"; COMMIT="$3"; ORIGEM="$4"; FONTE="${5:-$4}"
  export DEBIAN_FRONTEND=noninteractive
  export PATH="/opt/node/bin:/root/.cargo/bin:$PATH"
  cd /root  # o WSL arranca na pasta do Windows; numa worktree, o .git dela faz o git falhar

  # Pré-requisitos de docs/operations/00_development.md (Ubuntu 24.04) e o que o deb e o AppImage pedem.
  PACOTES=(build-essential libsecret-1-dev pkg-config imagemagick libgtk-3-0t64 libnss3 libasound2t64
    libgbm1 git curl ca-certificates xz-utils python3 unzip rpm fakeroot libfuse2t64)
  if ! dpkg -s "${PACOTES[@]}" >/dev/null 2>&1; then
    apt-get update -q >&2
    apt-get install -y -q "${PACOTES[@]}" >&2
  fi

  git config --global --add safe.directory '*'
  [ -d "$PASTA/.git" ] || git clone -q --no-checkout "$FONTE" "$PASTA" >&2
  cd "$PASTA"
  git cat-file -e "$COMMIT^{commit}" 2>/dev/null || git fetch -q "$FONTE" "+refs/heads/*:refs/remotes/origem/*" >&2
  git checkout -q --force "$COMMIT"
  git clean -fdxq -e node_modules
  echo "Commit: $(git log -1 --format='%h %s')" >&2

  # Node e pnpm nas versões exatas do package.json.
  NODE_V=$(sed -n 's/^ *"node": "\([0-9][0-9.]*\)".*/\1/p' package.json | head -1)
  PNPM_V=$(sed -n 's/^ *"packageManager": "pnpm@\([0-9][0-9.]*\)".*/\1/p' package.json)
  [ -n "$NODE_V" ] && [ -n "$PNPM_V" ] || falha "Não li as versões do Node e do pnpm do package.json."
  if [ "$(/opt/node/bin/node -v 2>/dev/null)" != "v$NODE_V" ]; then
    TMP=$(mktemp -d)
    curl -fsSL "https://nodejs.org/dist/v$NODE_V/node-v$NODE_V-linux-x64.tar.xz" -o "$TMP/node.tar.xz"
    curl -fsSL "https://nodejs.org/dist/v$NODE_V/SHASUMS256.txt" -o "$TMP/sums"
    ESPERADO=$(grep " node-v$NODE_V-linux-x64.tar.xz\$" "$TMP/sums" | cut -d' ' -f1)
    [ -n "$ESPERADO" ] && [ "$(sha256sum "$TMP/node.tar.xz" | cut -d' ' -f1)" = "$ESPERADO" ] ||
      falha "O sha256 do Node $NODE_V não confere."
    rm -rf /opt/node && mkdir -p /opt/node
    tar -xJf "$TMP/node.tar.xz" -C /opt/node --strip-components=1
    rm -rf "$TMP"
  fi
  [ "$(pnpm -v 2>/dev/null)" = "$PNPM_V" ] || npm install -g "pnpm@$PNPM_V" >&2
  if [ ! -x /root/.cargo/bin/rustc ]; then
    curl -fsSL https://sh.rustup.rs -o /tmp/rustup.sh
    sh /tmp/rustup.sh -y --profile minimal --default-toolchain stable >&2
  fi
  rustup update stable >&2

  pnpm install --frozen-lockfile >&2
  rm -rf release
  JOCA_VERSAO="$VERSAO" pnpm run dist:desktop:linux >&2

  APPIMAGE="release/Joca-Studio-x86_64.AppImage"
  DEB="release/Joca-Studio-$VERSAO-linux-amd64.deb"
  YML="release/latest-linux.yml"
  for f in "$APPIMAGE" "$DEB" "$YML"; do [ -f "$f" ] || falha "O build não produziu $f."; done
  grep -Eq "^version: ['\"]?${VERSAO//./[.]}['\"]?[[:space:]]*\$" "$YML" || falha "$YML não diz «version: $VERSAO»."
  # O build apaga a pasta desempacotada: lê-se o app-update.yml de dentro do .deb. O repo das versões é o
  # do jocaVersoes.ts do commit compilado.
  de_jocaversoes() { sed -n "s/^export const $1 = \"\([^\"]*\)\";.*/\1/p" packages/shared/src/jocaVersoes.ts; }
  DONO=$(de_jocaversoes REPO_VERSOES_DONO); NOME=$(de_jocaversoes REPO_VERSOES_NOME)
  [ -n "$DONO" ] && [ -n "$NOME" ] || falha "Não li o repo das versões de packages/shared/src/jocaVersoes.ts."
  APP_UPDATE=$(dpkg-deb --fsys-tarfile "$DEB" | tar -xO --wildcards '*/resources/app-update.yml' | tr -d '\r')
  grep -qx "owner: $DONO" <<<"$APP_UPDATE" && grep -qx "repo: $NOME" <<<"$APP_UPDATE" ||
    falha "O app-update.yml da app não aponta para $DONO/$NOME."
  mkdir -p "$ORIGEM/release"
  cp "$APPIMAGE" "$DEB" "$YML" "$ORIGEM/release/"
  exit 0
fi

# ---------- no Windows ----------
VERSAO="${1:-}"
[[ "$VERSAO" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)$ ]] ||
  falha "Uso: $0 <versão x.y.z> [<commit>]; recebi «$VERSAO»."
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
COMMIT=$(git -C "$REPO" rev-parse --verify "${2:-HEAD}^{commit}") || falha "Commit desconhecido: ${2:-HEAD}"
COMUM=$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)
command -v wsl.exe >/dev/null || falha "Este script corre no Windows (Git Bash) com o WSL."
command -v cygpath >/dev/null || falha "Corre-o no Git Bash."
export WSL_UTF8=1 MSYS_NO_PATHCONV=1

if ! wsl.exe -l -q | tr -d '\r\0' | grep -qx "$DISTRO"; then
  echo "A instalar o $DISTRO no WSL…" >&2
  wsl.exe --install -d "$DISTRO" --no-launch >&2
fi

# Este repo visto de dentro do Ubuntu (/c/Users/… → /mnt/c/Users/…). Numa worktree, o .git é um ficheiro
# com um caminho C:/… que o git do Ubuntu não lê: clona-se da pasta .git comum.
ORIGEM="/mnt$(cygpath -u "$REPO")"
FONTE="/mnt$(cygpath -u "$COMUM")"
ESTE="$ORIGEM/joca/scripts/$(basename "$0")"
# Copia-se o script para dentro sem \r (o checkout no Windows pode trazer CRLF).
wsl.exe -d "$DISTRO" -u root -- bash -c "tr -d '\r' < '$ESTE' > /root/compilar-linux.sh"
inicio=$(date +%s)
wsl.exe -d "$DISTRO" -u root -- bash /root/compilar-linux.sh --dentro "$VERSAO" "$COMMIT" "$ORIGEM" "$FONTE"

echo "Linux $VERSAO compilado em $(( ($(date +%s) - inicio) / 60 )) min:" >&2
for f in "Joca-Studio-x86_64.AppImage" "Joca-Studio-$VERSAO-linux-amd64.deb" latest-linux.yml; do
  [ -f "$REPO/release/$f" ] || falha "Falta $REPO/release/$f."
  echo "$REPO/release/$f"
done
