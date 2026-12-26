# O Node e o pnpm da cache do Mac que publica, para os scripts fazerem `source`. A versão é a que o
# repositório pede (`package.json`); a 26.13.1 fica atrás no PATH e serve enquanto a outra não lá estiver.
NODE_DA_CASA="$HOME/.cache/joca-studio-t3-node"
NODE_PEDIDO="$(sed -n 's/^ *"node": *"\([0-9.]*\)".*/\1/p' "$(dirname "${BASH_SOURCE[0]}")/../../package.json" 2>/dev/null || true)"
export PATH="$NODE_DA_CASA/pnpm/bin:$NODE_DA_CASA/node-v$NODE_PEDIDO-darwin-arm64/bin:$NODE_DA_CASA/node-v26.13.1-darwin-arm64/bin:$PATH"
