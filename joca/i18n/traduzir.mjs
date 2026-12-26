// Joca Studio — frente «tradução» (C10): traduz para pt-PT as frases de `frases-en.json` que ainda faltam
// no dicionário `apps/web/src/joca/i18n/pt-PT.json` (incremental: o que já lá está, incluindo correções à mão,
// nunca é reescrito). Usa o `claude` CLI em modo `-p`, sem ferramentas.
// Uso (na raiz do repo): node joca/i18n/extrair-frases.mjs && node joca/i18n/traduzir.mjs [--lote 200] [--paralelo 6]

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { GLOSSARIO } from "./glossario.mjs";

const fs = NodeFS;
const os = NodeOS;
const path = NodePath;

const raiz = process.cwd();
const FRASES = path.join(raiz, "joca/i18n/frases-en.json");
const DICIONARIO = path.join(raiz, "apps/web/src/joca/i18n/pt-PT.json");
const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const LOTE = arg("--lote", 200);
const PARALELO = arg("--paralelo", 6);
const MAX_LOTES = arg("--max-lotes", Infinity);
const MODELO = process.env.JOCA_I18N_MODELO ?? "sonnet";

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
        GLOSSARIO,
      ],
      { cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`claude saiu com ${code}: ${err.slice(0, 300)}`));
      const json = out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1);
      try {
        resolve(JSON.parse(json));
      } catch {
        reject(new Error(`resposta não é JSON: ${out.slice(0, 200)}`));
      }
    });
    p.stdin.end(JSON.stringify(objeto, null, 0));
  });
}

const marcadores = (s) => (s.match(/\{\d+\}/g) ?? []).sort().join(",");

const frases = JSON.parse(fs.readFileSync(FRASES, "utf8"));
const dic = fs.existsSync(DICIONARIO)
  ? JSON.parse(fs.readFileSync(DICIONARIO, "utf8"))
  : { exatas: {}, padroes: {} };

const pendentes = [
  ...frases.exatas
    .filter((f) => !(f.texto in dic.exatas))
    .map((f) => ({ tipo: "exatas", texto: f.texto })),
  ...frases.padroes
    .filter((f) => !(f.texto in dic.padroes))
    .map((f) => ({ tipo: "padroes", texto: f.texto })),
];
console.log(`pendentes: ${pendentes.length}`);

const lotes = [];
for (let i = 0; i < pendentes.length && lotes.length < MAX_LOTES; i += LOTE)
  lotes.push(pendentes.slice(i, i + LOTE));

function gravar() {
  const ordenar = (o) =>
    Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
  fs.mkdirSync(path.dirname(DICIONARIO), { recursive: true });
  fs.writeFileSync(
    DICIONARIO,
    JSON.stringify({ exatas: ordenar(dic.exatas), padroes: ordenar(dic.padroes) }, null, 2) + "\n",
  );
}

let feitos = 0;
let falhas = 0;
async function trabalhar(lote, n) {
  const pedido = Object.fromEntries(lote.map((f, i) => [String(i + 1), f.texto]));
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const resposta = await chamarClaude(pedido);
      for (const [i, f] of lote.entries()) {
        const t = resposta[String(i + 1)];
        if (typeof t !== "string" || marcadores(t) !== marcadores(f.texto)) {
          falhas++;
          continue;
        }
        dic[f.tipo][f.texto] = t;
      }
      feitos++;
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
console.log(`lotes ok: ${feitos}/${lotes.length}; frases rejeitadas (marcadores): ${falhas}`);
