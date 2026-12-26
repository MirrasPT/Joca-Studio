# Joca Studio na VPS (3.ª máquina)

A VPS passa a ser mais uma máquina do Joca Studio, ao lado dos teus computadores, só pela rede privada
WireGuard (`http://<JS_HOST>:3773`).

Nada aqui corre sozinho. Cada passo irreversível pede `SIM` escrito à mão. Todos podem correr-se outra vez.

## Antes de começar

- WireGuard ligado no aparelho de onde fazes SSH.
- Copiar `vps.local.env.example` para `vps.local.env`, nesta pasta, e preencher `JS_HOST` (o endereço da VPS
  na rede privada) e `REPO_SSH` (o repositório a instalar). Fica fora do git; sem ele os scripts param.
- Decidido: os três fornecedores entram (Claude, Codex, Antigravity). Falta: o GitHub dos agentes é só leitura ou também push.
- A versão a instalar em `vps.env` (`REPO_REF`). Por omissão `main`.

## Passos

1. Copiar esta pasta para a VPS (do Windows, em Git Bash), com o endereço da tua no lugar de `192.0.2.10`:
   `scp -r joca/scripts/vps root@192.0.2.10:/root/vps-instalacao`
2. Medir, só leitura (root): `bash /root/vps-instalacao/00-medir.sh`
3. Preparar o sistema (root, pede SIM em cada parte): `bash /root/vps-instalacao/10-preparar-sistema.sh`
   Cria o utilizador `joca-studio` com sudo **com palavra-passe**. Essa palavra-passe é o teu «sim»:
   os agentes pedem-na por um cartão privado sempre que precisam de mexer no sistema, nos sites ou nas bases de dados.
4. Instalar (como `joca-studio`, sem root): `sudo -iu joca-studio bash /home/joca-studio/vps-instalacao/20-instalar.sh`
   Na 1.ª vez pára e mostra uma chave: adiciona-a no GitHub como deploy key **só de leitura** e volta a correr.
5. Ferramentas dos agentes: `sudo -iu joca-studio bash /home/joca-studio/vps-instalacao/30-ferramentas.sh`
   Instala os três fornecedores — Claude, Codex e Antigravity (Gemini) —, o uv e o browser sem ecrã para o MCP
   de browser. Troca-se entre eles no Joca Studio, como nos PCs.
6. Ligar e emparelhar (root): `bash /root/vps-instalacao/40-ligar.sh`
   Prova que só responde na rede privada e mostra um código de 15 min. Em cada aparelho:
   Definições → Ambientes → + → `http://<JS_HOST>:3773` e o código.

## Fornecedores (login na VPS)

- **Codex:** `sudo -iu joca-studio codex login --device-auth` e abre o link no telemóvel. Antes, liga o
  «device code login» nas definições de segurança do ChatGPT.
- **Claude:** num PC, `claude setup-token`; o token vai para
  `/home/joca-studio/.config/joca-studio/segredos.env` (`CLAUDE_CODE_OAUTH_TOKEN=…`, ficheiro 0600) por
  um cartão privado, nunca colado no chat. Há relatos de erro 401 com este token em servidores: se acontecer,
  `sudo -iu joca-studio claude` e login por SSH.
- **Antigravity (Gemini):** login pelo Joca Studio, Definições → Fornecedores da máquina VPS (sem ecrã: por provar;
  se não der, `sudo -iu joca-studio ~/.local/bin/agy` por SSH).
- Depois: `systemctl restart joca-studio` e, no Joca Studio, Definições → Fornecedores da máquina VPS.

## Atualizar

`sudo -iu joca-studio bash /home/joca-studio/vps-instalacao/atualizar-vps.sh <ramo-ou-tag>` — copia os dados para
`~/.joca-studio-copias/`, compila a versão nova e reinicia; se algo falhar, volta à anterior.

## Nunca na VPS

`t3 up`, `t3 service install`, `t3 update`, `npx t3` e o SSH gerido do T3: instalam o T3 original em vez do nosso.

## Desfazer

`systemctl disable --now joca-studio` · `ufw delete allow in on wg0 to any port 3773 proto tcp` · tirar a máquina
«VPS» nos Ambientes de cada aparelho · apagar a deploy key no GitHub · (irreversível) `userdel -r joca-studio`.
