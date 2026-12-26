// Joca Studio — C10: traduz para pt-PT as frases do GT (`en.json` das apps) que nenhum dicionário do Joca tem,
// e guarda-as em `joca/i18n/gt-pt-PT.json` (chave = frase inglesa; o que lá está nunca é reescrito).
// Depois corre-se `catalogos-gt.mjs`, que escreve os `pt-PT.json` das apps. Usa o `claude` CLI em `-p`, sem ferramentas.
// Uso (na raiz): node joca/i18n/catalogos-gt.mjs --pendentes /tmp/p.json; node joca/i18n/traduzir-gt.mjs /tmp/p.json
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

import { GLOSSARIO } from "./glossario.mjs";

const EXTRA = "joca/i18n/gt-pt-PT.json";
const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const LOTE = arg("--lote", 120);
const PARALELO = arg("--paralelo", 6);
const MODELO = process.env.JOCA_I18N_MODELO ?? "sonnet";

const INSTRUCOES = `${GLOSSARIO}

Formato destas frases (biblioteca GT, sintaxe ICU):
- {nome} é um valor variável: mantém cada {nome} exatamente igual (podes mudar a ordem).
- {count, plural, one {…} other {…}} e {x, select, a {…} other {…}}: mantém a estrutura, as palavras-chave
  (plural, select, selectordinal, one, other, =0, =1, #) e os nomes das variáveis; traduz só o texto dentro das
  chavetas. # é o número.
- Um valor que é uma LISTA JSON é texto com elementos: traduz só as cadeias de texto da lista; os objetos
  ({"i":…, …}) ficam iguais, todos, e podes mudá-los de posição se a frase portuguesa o pedir. Devolve a lista.
- Glossário extra do Joca Studio: settle → concluir (settled → concluído); unsettle → reabrir; snooze → adiar;
  usage → utilização; issues → issues; issue tracker → gestor de issues; working → em curso; auto-settle →
  conclusão automática; cleanup (da voz) → limpeza; dictation → ditado; scratch thread → chat solto;
  checkpoint → checkpoint; T3 home → pasta de dados.`;

function chamarClaude(objeto) {
  return new Promise((resolve, reject) => {
    const p = NodeChildProcess.spawn(
      "claude",
      [
        "-p",
        "--model",
        MODELO,
        "--tools",
        "",
        "--no-session-persistence",
        "--system-prompt",
        INSTRUCOES,
      ],
      { cwd: NodeOS.tmpdir(), stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    // Lei 1: um lote sem resposta não pode ficar à espera para sempre.
    const prazo = setTimeout(() => {
      p.kill("SIGTERM");
      reject(new Error("sem resposta em 10 min"));
    }, 600_000);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      clearTimeout(prazo);
      if (code !== 0) return reject(new Error(`claude saiu com ${code}: ${err.slice(0, 300)}`));
      try {
        resolve(JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)));
      } catch {
        reject(new Error(`resposta não é JSON: ${out.slice(0, 200)}`));
      }
    });
    p.stdin.end(JSON.stringify(objeto));
  });
}

// Variáveis ICU ({nome}, {n, plural, …}, {x, select, …}) e chaves dos ramos têm de bater certo entre o inglês
// e o português; o texto dentro dos ramos é livre. Mini-leitor de ICU: devolve a assinatura ou `null` se partido.
function assinaturaIcu(texto) {
  let i = 0;
  const partes = [];
  const espaco = () => {
    while (/\s/.test(texto[i] ?? "")) i++;
  };
  const nome = () => {
    const m = /^[A-Za-z_][\w-]*|^=?\d+/.exec(texto.slice(i));
    if (!m) return null;
    i += m[0].length;
    return m[0];
  };
  function mensagem(fim) {
    while (i < texto.length) {
      const c = texto[i];
      if (c === "'" && texto[i + 1] === "'") i += 2;
      else if (c === "'" && /[{}#]/.test(texto[i + 1] ?? ""))
        i = texto.indexOf("'", i + 1) + 1 || texto.length;
      else if (c === "{") {
        i++;
        espaco();
        const variavel = nome();
        if (variavel === null) return false;
        espaco();
        if (texto[i] === "}") {
          partes.push(variavel);
          i++;
          continue;
        }
        if (texto[i] !== ",") return false;
        i++;
        espaco();
        const tipo = nome();
        espaco();
        if (texto[i] === ",") i++;
        const ramos = [];
        if (["plural", "select", "selectordinal"].includes(tipo)) {
          for (;;) {
            espaco();
            if (texto[i] === "}") break;
            if (texto.startsWith("offset:", i)) {
              i += 7;
              espaco();
              nome();
              continue;
            }
            const ramo = nome();
            espaco();
            if (ramo === null || texto[i] !== "{") return false;
            i++;
            ramos.push(ramo);
            if (!mensagem("}")) return false;
          }
        } else while (i < texto.length && texto[i] !== "}") i++;
        if (texto[i] !== "}") return false;
        i++;
        partes.push(`${variavel}:${tipo}(${ramos.sort().join(",")})`);
      } else if (c === "}") {
        if (fim === "}") {
          i++;
          return true;
        }
        return false;
      } else i++;
    }
    return fim === null;
  }
  return mensagem(null) ? partes.sort().join("|") : null;
}

// GT 2.0: um plural/select é ["var", "plural", { ramo: … }]; o nome, o tipo e os ramos ficam, o texto não.
const ehRamoGt2 = (x) =>
  Array.isArray(x) &&
  x.length === 3 &&
  ["plural", "select", "selectordinal"].includes(x[1]) &&
  x[2] !== null &&
  typeof x[2] === "object" &&
  !Array.isArray(x[2]);

// Elementos do `<T>`: tudo igual menos o texto dos filhos (`c`), que também se traduz.
const semTexto = (x) =>
  typeof x === "string"
    ? ""
    : ehRamoGt2(x)
      ? [x[0], x[1], Object.fromEntries(Object.entries(x[2]).map(([k, v]) => [k, semTexto(v)]))]
      : Array.isArray(x)
        ? x.map(semTexto).filter((y) => y !== "")
        : x && typeof x === "object"
          ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "c" ? semTexto(v) : v]))
          : x;
const objetos = (lista) =>
  (Array.isArray(lista) ? lista : [lista])
    .filter((x) => typeof x !== "string")
    .map((x) => JSON.stringify(semTexto(x)))
    .sort()
    .join("|");

function valida(fonte, pt) {
  if (fonte !== null && typeof fonte === "object") {
    return pt !== null && typeof pt === "object" && objetos(pt) === objetos(fonte);
  }
  if (typeof fonte !== "string" || typeof pt !== "string") return false;
  const esperada = assinaturaIcu(fonte);
  return esperada !== null && assinaturaIcu(pt) === esperada;
}

const pendentes = JSON.parse(NodeFS.readFileSync(process.argv[2], "utf8"));
const extra = NodeFS.existsSync(EXTRA) ? JSON.parse(NodeFS.readFileSync(EXTRA, "utf8")) : {};
const unicas = new Map();
for (const { fonte } of pendentes) {
  const chave = typeof fonte === "string" ? fonte : JSON.stringify(fonte);
  if (!Object.hasOwn(extra, chave)) unicas.set(chave, fonte);
}
const lista = [...unicas.entries()];
const lotes = [];
for (let i = 0; i < lista.length; i += LOTE) lotes.push(lista.slice(i, i + LOTE));
console.log(`por traduzir: ${lista.length} em ${lotes.length} lotes`);

function gravar() {
  const ordenado = Object.fromEntries(Object.entries(extra).sort(([a], [b]) => a.localeCompare(b)));
  NodeFS.writeFileSync(EXTRA, `${JSON.stringify(ordenado, null, 2)}\n`);
}

let rejeitadas = 0;
let lotesOk = 0;
async function trabalhar(lote, n) {
  const pedido = Object.fromEntries(lote.map(([, fonte], i) => [String(i + 1), fonte]));
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const resposta = await chamarClaude(pedido);
      for (const [i, [chave, fonte]] of lote.entries()) {
        const pt = resposta[String(i + 1)];
        if (valida(fonte, pt)) extra[chave] = pt;
        else rejeitadas++;
      }
      lotesOk++;
      gravar();
      console.log(`lote ${n + 1}/${lotes.length} ok`);
      return;
    } catch (e) {
      console.error(`lote ${n + 1} tentativa ${tentativa}: ${e.message}`);
    }
  }
}

const fila = lotes.map((l, n) => [l, n]);
await Promise.all(
  Array.from({ length: PARALELO }, async () => {
    while (fila.length) {
      const [l, n] = fila.shift();
      await trabalhar(l, n);
    }
  }),
);
gravar();
console.log(`lotes ok: ${lotesOk}/${lotes.length}; rejeitadas na validação: ${rejeitadas}`);
process.exitCode = lotesOk === lotes.length && rejeitadas === 0 ? 0 : 1;
