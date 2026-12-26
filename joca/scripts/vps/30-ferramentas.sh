#!/usr/bin/env bash
# Passo 3 — como joca-studio. As ferramentas que os agentes usam na VPS: uv (MCPs em Python),
# browser sem ecrã para o MCP de browser, e os três fornecedores de IA (Claude, Codex, Antigravity/Gemini),
# como nos PCs: troca-se entre eles no Joca Studio.
# Uso: sudo -iu joca-studio bash /home/joca-studio/vps-instalacao/30-ferramentas.sh [--sem-claude] [--sem-codex] [--sem-antigravity]
# As bibliotecas do Chromium pedem sudo (palavra-passe do joca-studio) uma vez.
. "$(dirname "$0")/comum.sh"
exigir_utilizador
usar_node
CLAUDE=1; CODEX=1; ANTIGRAVITY=1
for a in "$@"; do case "$a" in
  --sem-claude) CLAUDE=0 ;; --sem-codex) CODEX=0 ;; --sem-antigravity) ANTIGRAVITY=0 ;;
  *) falha "opção desconhecida: $a" ;; esac; done

diz "uv (corre MCPs em Python com uvx)"
if command -v uv >/dev/null 2>&1 || [ -x "$HOME/.local/bin/uv" ]; then ok "já instalado"
else curl -LsSf https://astral.sh/uv/install.sh | sh; fi

diz "Browser sem ecrã (Chromium do Playwright) para o MCP de browser"
if ls "$HOME/.cache/ms-playwright"/chromium-* >/dev/null 2>&1; then ok "já instalado"
else
  echo "  Vai pedir a palavra-passe do $JS_USER para instalar as bibliotecas do sistema."
  npx -y playwright install --with-deps chromium
fi

if [ "$CLAUDE" = 1 ]; then
  diz "Claude Code"
  npm install -g @anthropic-ai/claude-code
  ok "$(claude --version)"
  echo "  Login: ver o guia (README.md, «Fornecedores»). Nunca colar o token no chat."
fi
if [ "$CODEX" = 1 ]; then
  diz "Codex"
  npm install -g @openai/codex
  ok "$(codex --version)"
  echo "  Login: codex login --device-auth (abre o link no telemóvel)."
fi
if [ "$ANTIGRAVITY" = 1 ]; then
  diz "Antigravity (agy, modelos Gemini)"
  # Instalador oficial: põe o agy em ~/.local/bin/agy (antigravity.google/docs/cli/install, lido 2026-12-08),
  # o mesmo sítio onde o Joca Studio o procura no Linux.
  if [ -x "$HOME/.local/bin/agy" ]; then ok "já instalado"
  else curl -fsSL https://antigravity.google/cli/install.sh | bash; fi
  "$HOME/.local/bin/agy" --version || echo "  AVISO: o agy não arranca neste processador (ex.: sem a instrução pclmul na VM)."
  echo "  Login: no Joca Studio, Definições → Fornecedores da máquina VPS → Antigravity (por provar sem ecrã)."
fi

echo
echo "Os MCPs (ex.: o de browser) ligam-se depois pelo Joca Studio, nas Definições da máquina VPS."
