#!/usr/bin/env node
// Uso: node joca/scripts/procurar-dados-pessoais.mjs <lista.txt> (ou JOCA_PALAVRAS). A lista fica fora do git.
// Uma expressão por linha; «permitir <caminho> :: <expressão>» abre exceção («*» todos, «pasta/» a pasta).
// Diz só ficheiro e linha. Sai com 0 sem achados, 1 com achados, 2 sem lista.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

function falhar(mensagem) {
  console.error(mensagem);
  process.exit(2);
}

const lista = process.argv[2] ?? process.env.JOCA_PALAVRAS;
if (!lista) falhar("Falta a lista de palavras: passa o caminho dela ou define JOCA_PALAVRAS.");

const proibidas = [];
const permitidas = [];
let linhas;
try {
  linhas = NodeFS.readFileSync(lista, "utf8").split(/\r?\n/);
} catch {
  falhar(`Não consigo ler a lista de palavras: ${lista}`);
}
for (const linha of linhas) {
  const texto = linha.trim();
  if (!texto || texto.startsWith("#")) continue;
  const permitir = /^permitir\s+(\S+)\s+::\s+(.+)$/.exec(texto);
  if (permitir) permitidas.push({ caminho: permitir[1], expressao: permitir[2] });
  else proibidas.push(texto);
}
if (proibidas.length === 0) falhar(`A lista não tem palavras: ${lista}`);

const juntar = (expressoes) => expressoes.map((e) => `(?:${e})`).join("|");
const proibida = new RegExp(juntar(proibidas), "iu");

const git = (...args) =>
  NodeChildProcess.execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    windowsHide: true,
  });
const raiz = git("rev-parse", "--show-toplevel").trim();
// Os seguidos e os novos ainda por acrescentar; o que o .gitignore deixa de fora não se publica.
const ficheiros = git("-C", raiz, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
  .split("\0")
  .filter(Boolean);

const achados = [];
for (const ficheiro of ficheiros) {
  const aqui = permitidas.filter(
    ({ caminho }) =>
      caminho === "*" ||
      caminho === ficheiro ||
      (caminho.endsWith("/") && ficheiro.startsWith(caminho)),
  );
  const retirar = aqui.length ? new RegExp(juntar(aqui.map((p) => p.expressao)), "giu") : undefined;
  const limpar = (texto) => (retirar ? texto.replace(retirar, "") : texto);

  if (proibida.test(limpar(ficheiro))) achados.push(`${ficheiro} (nome do ficheiro)`);

  let bytes;
  try {
    const caminho = NodePath.join(raiz, ficheiro);
    const estado = NodeFS.lstatSync(caminho);
    if (estado.isSymbolicLink()) bytes = Buffer.from(NodeFS.readlinkSync(caminho));
    else if (estado.isFile()) bytes = NodeFS.readFileSync(caminho);
    else continue;
  } catch {
    continue; // apagado no disco e ainda no índice
  }

  // Um binário (imagem, fonte) lê-se byte a byte: apanha texto guardado nos metadados.
  const binario = bytes.subarray(0, 8192).includes(0);
  const conteudo = limpar(bytes.toString(binario ? "latin1" : "utf8"));
  if (!proibida.test(conteudo)) continue;
  if (binario) {
    achados.push(`${ficheiro} (ficheiro binário)`);
    continue;
  }
  conteudo.split("\n").forEach((linha, indice) => {
    if (proibida.test(linha)) achados.push(`${ficheiro}:${indice + 1}`);
  });
}

for (const achado of achados) console.log(achado);
console.error(
  achados.length === 0
    ? `Nada encontrado em ${ficheiros.length} ficheiros.`
    : `${achados.length} ocorrências em ${ficheiros.length} ficheiros procurados.`,
);
process.exit(achados.length === 0 ? 0 : 1);
