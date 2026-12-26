// Joca Studio (B3.1): frases com «T3» do servidor e dos pacotes, para a web e o telemóvel trocarem a marca
// só nelas (texto do utilizador nunca casa). Uso, na raiz: `node joca/i18n/extrair-marca-servidor.mjs`;
// `--verificar` não escreve e sai com 1 se os JSON versionados estiverem desatualizados.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

// The same words the clients use: Joca Studio's name, and «chat» for a «thread».
import { jocaTextoDaMarca } from "../../packages/client-runtime/src/joca/marca.ts";

const raiz = process.cwd();
const require = NodeModule.createRequire(import.meta.url);
const tsDir = NodeFS.readdirSync(NodePath.join(raiz, "node_modules/.pnpm"))
  .filter((d) => d.startsWith("typescript@"))
  .sort()
  .pop();
const ts = require(NodePath.join(raiz, "node_modules/.pnpm", tsDir, "node_modules/typescript"));

const DESTINOS = [
  "apps/web/src/joca/i18n/marca-servidor.json",
  "apps/mobile/src/joca/i18n/marca-servidor.json",
];
const FONTES = [
  "apps/server/src",
  // `client-runtime` e `shared` correm nos próprios clientes: a web e o plugin do telemóvel já os cobrem.
  ...NodeFS.readdirSync(NodePath.join(raiz, "packages"))
    .filter((p) => p !== "client-runtime" && p !== "shared")
    .map((p) => `packages/${p}/src`),
].filter((d) => NodeFS.existsSync(NodePath.join(raiz, d)));
const IGNORAR =
  /(\.test\.|\.testkit\.|\.fixture\.|\/fixtures?\/|\/test\/|\/testing\/|\/joca\/|\.d\.ts$|\/scenarios\/)/;
// Identificadores que nunca se veem (variáveis de ambiente, pacotes, esquema de URL).
const TECNICO = /T3CODE|t3code|@t3tools|T3_|T3-|\[T3\./;
const MARCA = /\bT3\b/;
// «thread» is shown as «chat» too, but only in what reads as a message to a person: most server strings
// that say it are for agents, logs or code.
const THREAD = /\b[Tt]hreads?\b/;
const PARA_PESSOAS = /^[A-Z][^`\n#<=|_]{8,140}\.$/;
const PARA_AGENTES = /\/mcp\/|[Ii]nstructions|[Pp]rompt/;
const NAO_E_FRASE =
  /<\/?[A-Za-z!?][^>]*>|\b(SELECT|UPDATE|INSERT|DELETE)\b[\s\S]*\b(FROM|SET|INTO|WHERE)\b|\{\w+, (select|plural)\b/;

const listar = (d) =>
  NodeFS.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = NodePath.join(d, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : listar(p);
    return /\.(ts|tsx|mts)$/.test(e.name) && !IGNORAR.test(p) ? [p] : [];
  });

const exatas = new Map();
const padroes = new Map();
const normal = (s) => s.replace(/\s+/g, " ").trim();

/** Partes literais e expressões de uma cadeia `"a" + x + "b"` ou de um template. `null` se não é texto. */
function partesDe(no) {
  if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) return [no.text];
  if (ts.isTemplateExpression(no)) {
    const partes = [no.head.text];
    for (const span of no.templateSpans) partes.push(null, span.literal.text);
    return partes;
  }
  if (ts.isParenthesizedExpression(no)) return partesDe(no.expression);
  if (ts.isBinaryExpression(no) && no.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const esquerda = partesDe(no.left) ?? [null];
    const direita = partesDe(no.right) ?? [null];
    if (esquerda.every((p) => p === null) && direita.every((p) => p === null)) return null;
    return [...esquerda, ...direita];
  }
  return null;
}

function registar(partes, ficheiro) {
  const literal = partes.filter((p) => p !== null).join(" ");
  const comMarca = MARCA.test(literal);
  if ((!comMarca && !THREAD.test(literal)) || TECNICO.test(literal)) return;
  let n = 0;
  const padrao = normal(
    partes
      .map((p) => (p === null ? `{${n++}}` : p))
      .join("")
      .replace(/\}\{(\d+)\}/g, "} {$1}"),
  );
  if (!/[A-Za-z]{2}/.test(padrao.replace(/\{\d+\}/g, ""))) return;
  // Páginas HTML, SQL, XML e mensagens ICU não chegam a um nó de texto: ficam de fora.
  if (padrao.length > 400 || NAO_E_FRASE.test(padrao)) return;
  if (!comMarca && (PARA_AGENTES.test(ficheiro) || !PARA_PESSOAS.test(padrao))) return;
  const destino = jocaTextoDaMarca(padrao);
  if (destino === padrao) return;
  (n === 0 ? exatas : padroes).set(padrao, destino);
}

const ehChaveOuTipo = (no) => {
  const pai = no.parent;
  if (!pai) return true;
  return (
    ts.isImportDeclaration(pai) ||
    ts.isExportDeclaration(pai) ||
    ts.isLiteralTypeNode(pai) ||
    (ts.isPropertyAssignment(pai) && pai.name === no) ||
    (ts.isElementAccessExpression(pai) && pai.argumentExpression === no)
  );
};

// Sentences the server no longer writes, still saved in old chats: they keep showing the app's name.
const HISTORICAS = [
  "Antigravity could not save the turn because its disk or database was full. Check free space on the machine running T3 Code before retrying.",
  "It was denied access to a file or folder (EPERM). On macOS, allow T3 Code under System Settings > Privacy & Security > Files and Folders, or move the project out of Desktop, Documents, or Downloads, then retry the turn.",
  "OpenCode ended the turn with an error while T3 Code was reconnecting.",
  "OpenCode is waiting on a request T3 Code couldn't answer.",
  "T3 Code could not start this turn. Send the message again; if it keeps failing, check the server logs.",
  "T3 Code couldn't confirm how the OpenCode command ended.",
  "T3 could not confirm whether conversation history reached the provider. Retry the turn to recover the session.",
  "{0} sent nothing for {1} {2}, so T3 Code stopped the turn and restarted the agent. Send a message to continue.",
  "OpenCode asked for {0}, which T3 Code can't show. The question was declined.",
  'The Claude Code mod "{0}" is waiting for input in its terminal pane, which T3 Code cannot show. Disable the mod for sessions run from T3 Code, or run the task in the Claude Code terminal.',
  "{0} {1} does not work with this T3 Code release. {2} to {3}, then retry.",
  "Antigravity {0} predates the Antigravity CLI and no longer works with this T3 Code release. Update it in Antigravity setup.",
  "Antigravity {0} no longer works with this T3 Code release. Update it in Antigravity setup.",
  "Antigravity {0} only serves allowlisted editors, not T3 Code. {1} to {2} or newer, then retry.",
  // A linked computer not yet updated still sends these.
  "This provider version is known to be incompatible with this T3 Code release.",
  "This provider version is outside the supported range for this T3 Code release.",
  "This provider version has limited compatibility with this T3 Code release.",
  "The latest provider version is incompatible with this T3 Code release. Review provider settings.",
  "The {0} installer finished, but T3 Code cannot find the CLI.",
];
for (const texto of HISTORICAS) {
  const partes = texto.split(/\{\d+\}/).flatMap((parte, i) => (i ? [null, parte] : [parte]));
  registar(partes, "joca/i18n");
}

for (const fonte of FONTES) {
  for (const ficheiro of listar(NodePath.join(raiz, fonte))) {
    const codigo = NodeFS.readFileSync(ficheiro, "utf8");
    if (!MARCA.test(codigo) && !THREAD.test(codigo)) continue;
    const sf = ts.createSourceFile(ficheiro, codigo, ts.ScriptTarget.Latest, true);
    const visitar = (no) => {
      const ehMais = ts.isBinaryExpression(no) && no.operatorToken.kind === ts.SyntaxKind.PlusToken;
      const paiMais =
        no.parent !== undefined &&
        ts.isBinaryExpression(no.parent) &&
        no.parent.operatorToken.kind === ts.SyntaxKind.PlusToken;
      if (
        !paiMais &&
        (ehMais ||
          ts.isStringLiteral(no) ||
          ts.isNoSubstitutionTemplateLiteral(no) ||
          ts.isTemplateExpression(no)) &&
        !ehChaveOuTipo(no)
      ) {
        const partes = partesDe(no);
        if (partes) registar(partes, ficheiro.replaceAll("\\", "/"));
      }
      ts.forEachChild(no, visitar);
    };
    visitar(sf);
  }
}

const ordenar = (m) => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)));
// Mobile also needs its own tables of labels (`msg`) that say «thread»: they reach the screen as values,
// and the build only rewrites the other messages.
const catalogoMovel = JSON.parse(
  NodeFS.readFileSync(NodePath.join(raiz, "apps/mobile/src/i18n/translations/en.json"), "utf8"),
);
const doMovel = new Map(exatas);
for (const texto of Object.values(catalogoMovel)) {
  if (typeof texto === "string" && THREAD.test(texto) && jocaTextoDaMarca(texto) !== texto) {
    doMovel.set(texto, jocaTextoDaMarca(texto));
  }
}
const json = (frases) =>
  `${JSON.stringify({ exatas: ordenar(frases), padroes: ordenar(padroes) }, null, 2)}\n`;
const conteudo = (destino) => json(destino.startsWith("apps/mobile/") ? doMovel : exatas);

if (process.argv.includes("--verificar")) {
  const velhos = DESTINOS.filter((d) => {
    const caminho = NodePath.join(raiz, d);
    return !NodeFS.existsSync(caminho) || NodeFS.readFileSync(caminho, "utf8") !== conteudo(d);
  });
  console.log(
    `marca_servidor exatas=${exatas.size} padroes=${padroes.size} desatualizados=${velhos.length}`,
  );
  for (const d of velhos) console.log(`  desatualizado: ${d}`);
  process.exit(velhos.length ? 1 : 0);
}
for (const d of DESTINOS) NodeFS.writeFileSync(NodePath.join(raiz, d), conteudo(d));
console.log(
  `marca_servidor exatas=${exatas.size} padroes=${padroes.size} → ${DESTINOS.join(", ")}`,
);
