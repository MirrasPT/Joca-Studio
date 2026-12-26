#!/usr/bin/env bash
# Passo 4 — root. Liga o serviço, prova que só responde na rede privada e cria um código de
# emparelhamento de 15 minutos para o Mac, o Windows e o telemóvel.
# Uso (root): bash 40-ligar.sh
. "$(dirname "$0")/comum.sh"
exigir_root
[ -f "$JS_REPO_DIR/apps/server/dist/bin.mjs" ] || falha "Falta o build: corre primeiro o 20-instalar.sh como $JS_USER."

diz "Ligar o serviço joca-studio"
if systemctl is-active --quiet joca-studio; then ok "já está a correr"
elif confirmar "systemctl enable --now joca-studio (arranca agora e em cada arranque da VPS)"; then
  systemctl enable --now joca-studio
else exit 0; fi

diz "Provar pelo efeito"
for i in $(seq 1 30); do ss -H -ltn "sport = :$JS_PORT" | grep -q . && break; sleep 1; done
ESCUTA="$(ss -H -ltn "sport = :$JS_PORT" | awk '{print $4}')"
[ -n "$ESCUTA" ] || { journalctl -u joca-studio -n 40 --no-pager; falha "o servidor não abriu a porta $JS_PORT"; }
[ "$ESCUTA" = "$JS_HOST:$JS_PORT" ] || falha "está a escutar em $ESCUTA, devia ser só $JS_HOST:$JS_PORT"
ok "escuta só em $ESCUTA"
curl -fsS -o /dev/null "http://$JS_HOST:$JS_PORT/" && ok "responde na rede privada" || falha "não responde em http://$JS_HOST:$JS_PORT/"
PUBLICO="$(curl -fsS -4 --max-time 5 https://ifconfig.me 2>/dev/null || true)"
if [ -n "$PUBLICO" ]; then
  if curl -fsS -o /dev/null --max-time 5 "http://$PUBLICO:$JS_PORT/" 2>/dev/null; then
    falha "ATENÇÃO: responde no IP público $PUBLICO — para já o serviço (systemctl stop joca-studio)"
  fi
  ok "não responde no IP público ($PUBLICO)"
fi

diz "Código de emparelhamento (15 min)"
sudo -u "$JS_USER" env PATH="$JS_NODE_DIR/bin:/usr/bin:/bin" \
  node "$JS_REPO_DIR/apps/server/dist/bin.mjs" auth pairing create \
  --base-dir "$JS_DATA" --base-url "http://$JS_HOST:$JS_PORT" --ttl 15m --label "VPS"
echo
echo "Em cada aparelho (com o WireGuard ligado): Definições → Ambientes → + → http://$JS_HOST:$JS_PORT e o código acima."
echo "Mais códigos: volta a correr este script (não religa o serviço)."
