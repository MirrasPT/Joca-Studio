#!/usr/bin/env bash
# Passo 1 — root. Pacotes do sistema, utilizador, firewall e o ficheiro do serviço (sem o ligar).
# Cada parte pede «SIM». Pode correr-se outra vez: salta o que já está feito.
# Uso (root): bash 10-preparar-sistema.sh
. "$(dirname "$0")/comum.sh"
exigir_root

PACOTES=(build-essential python3 python3-venv pipx git curl xz-utils sqlite3 ca-certificates)
diz "Pacotes do sistema: ${PACOTES[*]}"
EM_FALTA=()
for p in "${PACOTES[@]}"; do dpkg -s "$p" >/dev/null 2>&1 || EM_FALTA+=("$p"); done
if [ ${#EM_FALTA[@]} = 0 ]; then ok "todos instalados"
elif confirmar "Instalar com apt: ${EM_FALTA[*]} (não mexe no Node nem nos sites)"; then
  apt-get update && apt-get install -y --no-install-recommends "${EM_FALTA[@]}"
fi

diz "Utilizador $JS_USER"
if id "$JS_USER" >/dev/null 2>&1; then ok "já existe"
elif confirmar "Criar $JS_USER com sudo COM palavra-passe (grupo sudo). Vais escolher a palavra-passe a seguir."; then
  useradd --create-home --shell /bin/bash "$JS_USER"
  chmod 0750 "$JS_HOME"
  passwd "$JS_USER"
  usermod -aG sudo "$JS_USER"
  ok "criado; sudo pede sempre a palavra-passe (nunca NOPASSWD)"
fi
# Garantia: nenhum NOPASSWD para este utilizador.
if grep -rqs "^$JS_USER.*NOPASSWD" /etc/sudoers /etc/sudoers.d/; then
  falha "Há uma regra NOPASSWD para $JS_USER em /etc/sudoers*. Tira-a: o sim do dono passa pela palavra-passe."
fi

diz "Firewall: porta $JS_PORT só pela rede privada (wg0)"
if ufw status | grep -q "$JS_PORT/tcp on wg0"; then ok "regra já existe"
elif confirmar "ufw allow in on wg0 to any port $JS_PORT proto tcp (nada aberto à internet)"; then
  ufw allow in on wg0 to any port "$JS_PORT" proto tcp comment "Joca Studio (rede privada)"
fi

diz "Serviço systemd (só o ficheiro; ligar é o passo 40)"
DESTINO=/etc/systemd/system/joca-studio.service
SERVICO="$(mktemp)"
sed "s|@JS_HOST@|$JS_HOST|g; s|@JS_PORT@|$JS_PORT|g" "$AQUI/joca-studio.service" >"$SERVICO"
if cmp -s "$SERVICO" "$DESTINO"; then ok "já instalado e igual"
elif confirmar "Copiar joca-studio.service para $DESTINO (não arranca ainda)"; then
  install -m 0644 "$SERVICO" "$DESTINO"
  systemctl daemon-reload
  ok "instalado; arranca no passo 40"
fi
rm -f "$SERVICO"

diz "Pasta dos scripts para o $JS_USER"
install -d -o "$JS_USER" -g "$JS_USER" -m 0750 "$JS_HOME/vps-instalacao"
cp "$AQUI"/*.sh "$AQUI"/vps.env "$AQUI"/vps.local.env "$AQUI"/joca-studio.service "$JS_HOME/vps-instalacao/"
chown -R "$JS_USER:$JS_USER" "$JS_HOME/vps-instalacao"
ok "copiados para $JS_HOME/vps-instalacao"
echo
echo "Seguinte: sudo -iu $JS_USER bash $JS_HOME/vps-instalacao/20-instalar.sh"
