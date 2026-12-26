// Joca Studio — C10: escreve o `pt-PT.json` do GT de cada app (web, telemóvel, desktop) a partir de uma fonte
// única: `joca/i18n/gt-pt-PT.json` (frases só do GT, `traduzir-gt.mjs`) e os dicionários `apps/*/src/joca/i18n`.
// A marca entra aqui; no telemóvel sai também a chave da frase já trocada pelo `plugin-babel.cjs`.
// Uso (na raiz): node joca/i18n/catalogos-gt.mjs [--pendentes <ficheiro.json>]   (sai com 1 se faltar alguma)
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const raiz = process.cwd();
const ler = (f) => JSON.parse(NodeFS.readFileSync(NodePath.join(raiz, f), "utf8"));
const requireDesktop = NodeModule.createRequire(NodePath.join(raiz, "apps/desktop/package.json"));
const gtInternal = await import(
  NodeURL.pathToFileURL(requireDesktop.resolve("gt-i18n/internal")).href
);
const hashMessage = gtInternal.hashContent ?? gtInternal.hashMessage;

// Traduções feitas à mão antes do GT ter tudo (C10, vaga 1), por chave: ganham a qualquer outra fonte.
const MANUAIS = ler("joca/i18n/gt-chaves-pt-PT.json");
const EXTRA_F = "joca/i18n/gt-pt-PT.json";
const extra = NodeFS.existsSync(EXTRA_F) ? ler(EXTRA_F) : {};
const dicionarios = [
  ler("apps/web/src/joca/i18n/pt-PT.json"),
  ler("apps/mobile/src/joca/i18n/pt-PT.json"),
];

// Regras da marca de cada app (iguais às do código que mostra o texto).
const MARCA = {
  web: [
    /\bJoca Studio(?: T3)?\b|(?<!original )\bT3(?: Code)?\b(?! original| Code original)/g,
    "JOCA STUDIO",
  ],
  mobile: [/\bT3 Code\b|\bT3\b(?! Connect\b| Chat\b)/g, "JOCA STUDIO"],
  desktop: [/(?<!original )\bT3(?: Code)?\b(?! original| Code original)/g, "JOCA STUDIO"],
};

const normal = (s) => s.replace(/\s+/g, " ").trim();
const SIMPLES = /\{([A-Za-z_]\w*)\}/g;
const temIcuComplexo = (s) =>
  /\{\s*\w+\s*,\s*(plural|select|selectordinal|number|date|time)\b/.test(s);

function porDicionario(fonte) {
  if (temIcuComplexo(fonte)) return null;
  const chave = normal(fonte);
  const nomes = [...chave.matchAll(SIMPLES)].map((m) => m[1]);
  if (nomes.length === 0) {
    for (const d of dicionarios) if (Object.hasOwn(d.exatas, chave)) return d.exatas[chave];
    return null;
  }
  // `{nome}` do GT → `{0}` do dicionário, pela ordem em que aparecem (um nome repetido é um só valor).
  const unicos = [...new Set(nomes)];
  if (unicos.length !== nomes.length) return null;
  const padrao = chave.replace(SIMPLES, (_, n) => `{${unicos.indexOf(n)}}`);
  for (const d of dicionarios) {
    if (!Object.hasOwn(d.padroes, padrao)) continue;
    const pt = d.padroes[padrao];
    return pt.replace(/\{(\d+)\}/g, (m, i) => (unicos[Number(i)] ? `{${unicos[Number(i)]}}` : m));
  }
  return null;
}

// GT 2.0 guarda interpolações como arrays: ["texto ", ["var"], " fim"] e plurais/selects como
// ["var", "plural"|"select"|"selectordinal", { one: ..., other: ... }]. Convertemos de/para ICU
// para reaproveitar todas as traduções já existentes em gt-pt-PT.json e nos dicionários pt-PT.
const ehVarGt2 = (v) => Array.isArray(v) && v.length === 1 && typeof v[0] === "string";
const ehRamoGt2 = (v) =>
  Array.isArray(v) &&
  v.length === 3 &&
  typeof v[0] === "string" &&
  (v[1] === "plural" || v[1] === "select" || v[1] === "selectordinal") &&
  v[2] !== null &&
  typeof v[2] === "object" &&
  !Array.isArray(v[2]);

// Índice normalizado de `gt-pt-PT.json`:
// 1) remove `"k":"_gt_..."` de nós JSX antigos;
// 2) converte chaves ICU com plural/select para forma canónica GT 2.0 (ramos ordenados),
//    para casar independentemente da ordem dos ramos no ICU antigo.
function ordenarGt2(valor) {
  if (ehVarGt2(valor)) return valor;
  if (ehRamoGt2(valor)) {
    const ramos = Object.fromEntries(
      Object.entries(valor[2])
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, ordenarGt2(v)]),
    );
    return [valor[0], valor[1], ramos];
  }
  if (Array.isArray(valor)) return valor.map(ordenarGt2);
  if (valor && typeof valor === "object") {
    const out = {};
    for (const [k, v] of Object.entries(valor)) {
      if (k === "k" && typeof v === "string" && v.startsWith("_gt_")) continue;
      out[k] = ordenarGt2(v);
    }
    return out;
  }
  return valor;
}
const extraNormalizado = new Map();
for (const [k, v] of Object.entries(extra)) {
  if (k.startsWith("[") || k.startsWith("{")) {
    try {
      const norm = JSON.stringify(ordenarGt2(JSON.parse(k)));
      if (!extraNormalizado.has(norm)) extraNormalizado.set(norm, ordenarGt2(v));
    } catch {}
  } else if (typeof v === "string" && temIcuComplexo(k)) {
    const gt2K = icuParaGt2(k);
    const gt2V = icuParaGt2(v);
    if (gt2K !== null && gt2V !== null) {
      const norm = JSON.stringify(ordenarGt2(gt2K));
      if (!extraNormalizado.has(norm)) extraNormalizado.set(norm, ordenarGt2(gt2V));
    }
  }
}

function gt2ParaIcu(valor) {
  if (typeof valor === "string") return valor;
  if (!Array.isArray(valor)) return null;
  let out = "";
  for (const el of valor) {
    if (typeof el === "string") out += el;
    else if (ehVarGt2(el)) out += `{${el[0]}}`;
    else if (ehRamoGt2(el)) {
      const entradas = Object.entries(el[2]).toSorted(([a], [b]) =>
        a === "other" ? 1 : b === "other" ? -1 : 0,
      );
      const casos = [];
      for (const [k, v] of entradas) {
        const sub = gt2ParaIcu(v);
        if (sub === null) return null;
        casos.push(`${k} {${sub}}`);
      }
      out += `{${el[0]}, ${el[1]}, ${casos.join(" ")}}`;
    } else return null;
  }
  return out;
}

function icuParaGt2(icu) {
  if (typeof icu !== "string") return icu;
  const parsePartes = (str, inicio, fim) => {
    const partes = [];
    let buf = "";
    let i = inicio;
    const despejar = () => {
      if (buf.length > 0) {
        partes.push(buf);
        buf = "";
      }
    };
    while (i < fim) {
      if (str[i] === "'") {
        if (str[i + 1] === "'") {
          buf += "'";
          i += 2;
          continue;
        }
        if (str[i + 1] === "{" || str[i + 1] === "}") {
          buf += str[i + 1];
          i += 2;
          continue;
        }
      }
      if (str[i] === "{") {
        // Encontrar a chaveta de fecho correspondente.
        let nivel = 1;
        let j = i + 1;
        while (j < fim && nivel > 0) {
          if (str[j] === "{") nivel++;
          else if (str[j] === "}") nivel--;
          j++;
        }
        if (nivel !== 0) return null;
        const interior = str.slice(i + 1, j - 1);
        const simples = /^([A-Za-z_]\w*)$/.exec(interior.trim());
        if (simples) {
          despejar();
          partes.push([simples[1]]);
          i = j;
          continue;
        }
        const cab = /^([A-Za-z_]\w*)\s*,\s*(plural|select|selectordinal)\s*,\s*([\s\S]+)$/.exec(
          interior.trim(),
        );
        if (!cab) return null;
        const [, nomeVar, tipo, corpo] = cab;
        const ramos = {};
        let k = 0;
        while (k < corpo.length) {
          while (k < corpo.length && /\s/.test(corpo[k])) k++;
          if (k >= corpo.length) break;
          const kIni = k;
          while (k < corpo.length && !/[\s{]/.test(corpo[k])) k++;
          const chaveRamo = corpo.slice(kIni, k);
          while (k < corpo.length && /\s/.test(corpo[k])) k++;
          if (corpo[k] !== "{") return null;
          let niv = 1;
          const vIni = k + 1;
          k++;
          while (k < corpo.length && niv > 0) {
            if (corpo[k] === "{") niv++;
            else if (corpo[k] === "}") niv--;
            k++;
          }
          if (niv !== 0) return null;
          const sub = parsePartes(corpo, vIni, k - 1);
          if (sub === null) return null;
          ramos[chaveRamo] =
            sub.length === 0 ? "" : sub.length === 1 && typeof sub[0] === "string" ? sub[0] : sub;
        }
        despejar();
        partes.push([nomeVar, tipo, ramos]);
        i = j;
        continue;
      }
      buf += str[i++];
    }
    despejar();
    return partes;
  };
  const partes = parsePartes(icu, 0, icu.length);
  if (partes === null) return null;
  if (partes.length === 1 && typeof partes[0] === "string") return partes[0];
  return partes;
}

/** Tradução de uma entrada do `en.json` (texto ICU, GT 2.0 array ou JSX do `<T>`), sem a marca; `null` se faltar. */
export function traducaoDe(fonte) {
  const chave = typeof fonte === "string" ? fonte : JSON.stringify(fonte);
  if (Object.hasOwn(extra, chave)) return extra[chave];
  if (typeof fonte !== "string") {
    const norm = JSON.stringify(ordenarGt2(fonte));
    if (extraNormalizado.has(norm)) return extraNormalizado.get(norm);
  }
  if (typeof fonte === "string") {
    const comAspas = fonte.replace(/'/g, "''");
    if (comAspas !== fonte && Object.hasOwn(extra, comAspas)) {
      return typeof extra[comAspas] === "string"
        ? extra[comAspas].replace(/''/g, "'")
        : extra[comAspas];
    }
    return porDicionario(fonte);
  }
  if (Array.isArray(fonte)) {
    const icu = gt2ParaIcu(fonte);
    if (icu !== null) {
      const comAspas = icu.replace(/'/g, "''");
      const ptIcu = Object.hasOwn(extra, icu)
        ? extra[icu]
        : comAspas !== icu && Object.hasOwn(extra, comAspas)
          ? extra[comAspas]
          : porDicionario(icu);
      if (typeof ptIcu === "string") {
        const convertido = icuParaGt2(ptIcu);
        if (convertido !== null) return convertido;
      }
    }
  }
  return null;
}

const marcar = (valor, [regex, nome]) => {
  if (typeof valor === "string") return valor.replace(regex, nome);
  if (ehVarGt2(valor)) return valor;
  if (ehRamoGt2(valor)) {
    return [
      valor[0],
      valor[1],
      Object.fromEntries(Object.entries(valor[2]).map(([k, v]) => [k, marcar(v, [regex, nome])])),
    ];
  }
  if (Array.isArray(valor)) return valor.map((v) => marcar(v, [regex, nome]));
  if (valor && typeof valor === "object") {
    return Object.fromEntries(
      Object.entries(valor).map(([k, v]) => [k, k === "c" ? marcar(v, [regex, nome]) : v]),
    );
  }
  return valor;
};

// Contextos (`$context`/`context=`) do código, para refazer a chave de uma frase com contexto.
function contextos(pastas) {
  const achados = new Set();
  const varrer = (dir) => {
    for (const nome of NodeFS.readdirSync(dir)) {
      if (nome === "node_modules") continue;
      const p = NodePath.join(dir, nome);
      if (NodeFS.statSync(p).isDirectory()) varrer(p);
      else if (/\.(ts|tsx)$/.test(nome)) {
        const texto = NodeFS.readFileSync(p, "utf8");
        for (const m of texto.matchAll(/(?:\$?context:\s*|context=)"((?:[^"\\\r\n]|\\.)*)"/g)) {
          try {
            achados.add(JSON.parse(`"${m[1]}"`));
          } catch {}
        }
      }
    }
  };
  for (const p of pastas) varrer(NodePath.join(raiz, p));
  return [...achados];
}

const APPS = ["web", "mobile", "desktop"];
const pendentes = [];
let total = 0;
for (const app of APPS) {
  const dir = `apps/${app}/src/i18n/translations`;
  const en = ler(`${dir}/en.json`);
  const saida = {};
  const marcaMovel = {};
  const ctxs =
    app === "mobile"
      ? contextos(["apps/mobile/src", "packages/client-runtime/src", "packages/shared/src"])
      : [];
  for (const [chave, fonte] of Object.entries(en)) {
    total += 1;
    const pt = MANUAIS[app]?.[chave] ?? traducaoDe(fonte);
    if (pt === null) {
      pendentes.push({ app, chave, fonte });
      continue;
    }
    saida[chave] = marcar(pt, MARCA[app]);
    if (app === "mobile" && typeof fonte === "string" && MARCA.mobile[0].test(fonte)) {
      MARCA.mobile[0].lastIndex = 0;
      const contexto = [undefined, ...ctxs].find(
        (c) => hashMessage(fonte, { ...(c ? { $context: c } : {}), $format: "ICU" }) === chave,
      );
      // Chave que não se refaz a partir do texto: frase de um `<T>`, que o plugin traduz antes do GT a ver.
      if (contexto === undefined && hashMessage(fonte, { $format: "ICU" }) !== chave) continue;
      const fonteMarcada = fonte.replace(MARCA.mobile[0], MARCA.mobile[1]);
      const opcoes = { ...(contexto ? { $context: contexto } : {}), $format: "ICU" };
      marcaMovel[hashMessage(fonteMarcada, opcoes)] = saida[chave];
    }
    MARCA.mobile[0].lastIndex = 0;
  }
  NodeFS.writeFileSync(
    NodePath.join(raiz, `${dir}/pt-PT.json`),
    `${JSON.stringify(saida, null, 2)}\n`,
  );
  if (app === "mobile") {
    NodeFS.writeFileSync(
      NodePath.join(raiz, "apps/mobile/src/joca/i18n/gt-marca-pt-PT.json"),
      `${JSON.stringify(marcaMovel, null, 2)}\n`,
    );
  }
  console.log(`${app}: ${Object.keys(saida).length}/${Object.keys(en).length} em pt-PT`);
}

const i = process.argv.indexOf("--pendentes");
if (i > 0) NodeFS.writeFileSync(process.argv[i + 1], `${JSON.stringify(pendentes, null, 2)}\n`);
console.log(`por traduzir: ${pendentes.length} de ${total}`);
process.exitCode = pendentes.length > 0 ? 1 : 0;
