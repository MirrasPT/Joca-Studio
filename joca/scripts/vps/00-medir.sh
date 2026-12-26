#!/usr/bin/env bash
# Passo 0 — só lê. Diz o que já existe na VPS e o que falta, sem mudar nada.
# Uso (root): bash 00-medir.sh
. "$(dirname "$0")/comum.sh"
exigir_root

diz "Sistema"
. /etc/os-release && ok "$PRETTY_NAME, $(uname -m), $(nproc) CPUs"
free -h | awk '/Mem:/ {print "  memória livre: " $7 " de " $2}'
df -h / | awk 'NR==2 {print "  disco livre: " $4 " de " $2}'

diz "Rede privada"
if ip -4 addr show wg0 2>/dev/null | grep -q "inet $JS_HOST/"; then ok "wg0 com $JS_HOST"; else echo "  FALTA: wg0 sem $JS_HOST"; fi

diz "Porta $JS_PORT"
if ss -H -ltn "sport = :$JS_PORT" | grep -q .; then
  echo "  OCUPADA:"; ss -ltnp "sport = :$JS_PORT"
else ok "livre"; fi

diz "Pacotes do sistema"
for p in build-essential python3 python3-venv pipx git curl xz-utils sqlite3 ca-certificates; do
  if dpkg -s "$p" >/dev/null 2>&1; then ok "$p"; else echo "  FALTA: $p"; fi
done

diz "Utilizador $JS_USER"
if id "$JS_USER" >/dev/null 2>&1; then
  ok "existe ($(id "$JS_USER"))"
  [ -x "$JS_NODE_DIR/bin/node" ] && ok "Node: $("$JS_NODE_DIR/bin/node" -v)" || echo "  falta o Node na pasta dele"
  [ -d "$JS_REPO_DIR/.git" ] && ok "repo: $(git -C "$JS_REPO_DIR" rev-parse --short HEAD 2>/dev/null)" || echo "  falta o repo"
else echo "  não existe (o 10-preparar-sistema.sh cria-o)"; fi

diz "Firewall"
ufw status | grep -E "Status|$JS_PORT" || true

diz "Serviço"
systemctl is-enabled joca-studio 2>/dev/null && systemctl is-active joca-studio || echo "  serviço joca-studio ainda não instalado"
