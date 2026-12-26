// Joca Studio (C10): extrai as frases de interface (inglês) dos componentes web do T3, sem os editar.
// Uso, na raiz: `node joca/i18n/extrair-frases.mjs` → `joca/i18n/frases-en.json` ({ exatas, padroes }).
// Padrões = template literals e filhos JSX mistos, com `{0}`, `{1}`… no lugar de cada expressão.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const fs = NodeFS;
const path = NodePath;
const require = NodeModule.createRequire(import.meta.url);
const raiz = process.cwd();
const tsDir = fs
  .readdirSync(path.join(raiz, "node_modules/.pnpm"))
  .filter((d) => d.startsWith("typescript@"))
  .sort()
  .pop();
const ts = require(path.join(raiz, "node_modules/.pnpm", tsDir, "node_modules/typescript"));

// A web e os pacotes de onde ela recebe texto já pronto (descrições de definições, rótulos de estados, âmbitos).
const FONTES = [
  "apps/web/src",
  "packages/contracts/src",
  "packages/client-runtime/src",
  "packages/shared/src",
].map((d) => path.join(raiz, d));
const IGNORAR_FICHEIRO =
  /(\.test\.|\.bench\.|\.browser\.|routeTree\.gen\.ts|test-fixtures|\/joca\/|\.d\.ts$|\/terminal\/ghostty\/|composer-code-languages\.ts|contextChipAccents\.ts|appearanceFonts\.ts|\.worker\.ts$)/;
// Ficheiros onde só as frases com maiúscula inicial são visíveis (o resto são palavras-chave de pesquisa).
const SO_MAIUSCULAS = /settingsSearch\.ts$/;

// Atributos/propriedades que nunca são texto visível.
const NOMES_TECNICOS = new Set([
  "className",
  "class",
  "id",
  "key",
  "href",
  "src",
  "type",
  "role",
  "variant",
  "size",
  "side",
  "align",
  "name",
  "value",
  "defaultValue",
  "htmlFor",
  "target",
  "rel",
  "method",
  "mode",
  "kind",
  "tone",
  "color",
  "icon",
  "path",
  "to",
  "from",
  "route",
  "inputMode",
  "autoComplete",
  "lang",
  "dir",
  "as",
  "slot",
  "orientation",
  "position",
  "placement",
  "sideOffset",
  "state",
  "status",
  "testId",
  "data-testid",
  "keybinding",
  "command",
  "shortcut",
  "event",
  "format",
  "pattern",
  "accept",
  "language",
  "locale",
  "theme",
  "cursor",
  "tag",
  "level",
  "fontFamily",
  "font",
  "url",
  "query",
  "hash",
  "storageKey",
]);
// Chamadas cujos argumentos nunca aparecem no ecrã.
const CHAMADAS_TECNICAS =
  /^(cn|cva|clsx|twMerge|console\.\w+|import|require|.*\.(startsWith|endsWith|includes|split|join|replace|replaceAll|indexOf|match|test|get|set|has|delete|querySelector|querySelectorAll|closest|matches|getItem|setItem|removeItem|addEventListener|removeEventListener|dispatchEvent|getAttribute|setAttribute|removeAttribute|getPropertyValue|setProperty|toLocaleString|toLocaleDateString|toLocaleTimeString|padStart|padEnd|localeCompare|emit|on|off|log|debug|warn|info|error|trace|annotate|withSpan|fn|span|tagged|TaggedError|Tag|Literal|Literals|TemplateLiteral|Struct)|Schema\..*|Effect\..*|Context\..*|Data\..*|keyof|fetch|new URL|URL|RegExp|Symbol|Symbol\.for|useLocalStorage|getLocalStorageItem|setLocalStorageItem|createFileRoute|createRoute|redirect|navigate|useNavigate|useParams|useSearch|matchMedia|Intl\.\w+)$/;

const tokens0 = (t) => t.split(" ").length;

function pareceFrase(s, jsx = false) {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length < 2 || t.length > 400) return false;
  if (!/[A-Za-z]{2}/.test(t)) return false;
  if (/^(https?:|mailto:|data:|\.{0,2}\/|#|@|--|\$)/.test(t)) return false;
  // Carateres de código, salvo em frases longas (descrições com exemplos: «such as $x^2$ or \\[x^2\\]»).
  const fraseLonga = tokens0(t) >= 6 && /[.?!)]$/.test(t);
  if (/=>|\|\||&&/.test(t) || (!fraseLonga && /[{}<>=;`\\]/.test(t))) return false;
  if (/^[a-z0-9]+([-_.:/][a-z0-9]+)+$/i.test(t) && !/\s/.test(t)) return false; // kebab, snake, caminhos, chaves
  if (/^[a-z]+[A-Z]\w*$/.test(t)) return false; // camelCase
  if (/^[A-Z0-9_]+$/.test(t) && t.length > 3) return false; // CONSTANTES
  // Lista de classes (tailwind) ou seletores.
  const tokens = t.split(" ");
  if (
    tokens.every((k) => /^[!a-z0-9:\-[\]/.%#()_,&>*+~"'=@]+$/.test(k)) &&
    tokens.some((k) => /[-:[\]]/.test(k))
  )
    return false;
  // Palavra solta em minúsculas = identificador, salvo texto JSX («across», «or» entre controlos).
  if (!jsx && /^[a-z]/.test(t) && tokens.length < 2) return false;
  return true;
}

const exatas = new Map(); // texto -> ficheiro
const padroes = new Map(); // padrão -> ficheiro

// Frases do GT (`msg("… {nome} …")`, T3 de 20 nov): os valores passam a `{0}`, `{1}`, como nos padrões,
// e o `''` do ICU volta a ser o apóstrofo que aparece no ecrã. Plurais e `select` ficam de fora.
function padraoIcu(t) {
  if (!/\{[A-Za-z_]\w*\}/.test(t) || /\{\s*\w+\s*,/.test(t)) return null;
  const nomes = [];
  return t.replace(/''/g, "'").replace(/\{([A-Za-z_]\w*)\}/g, (_, nome) => {
    if (!nomes.includes(nome)) nomes.push(nome);
    return `{${nomes.indexOf(nome)}}`;
  });
}

function guardarExata(texto, ficheiro, jsx = false) {
  const t = texto.replace(/\s+/g, " ").trim();
  const icu = padraoIcu(t);
  if (icu !== null) {
    if (/[A-Za-z]{3,} [A-Za-z]/.test(icu) && !padroes.has(icu)) padroes.set(icu, ficheiro);
    return;
  }
  if (SO_MAIUSCULAS.test(ficheiro) && !/^[A-Z]/.test(t)) return;
  if (/^(oklch|rgba?|hsla?|var)\(/.test(t)) return;
  if (pareceFrase(t, jsx) && !exatas.has(t)) exatas.set(t, ficheiro);
}
function guardarPadrao(partes, ficheiro, jsx = false) {
  // partes: array de strings e null (= expressão); gera variantes já expandidas.
  let i = 0;
  const p = partes
    .map((x) => (x === null ? `{${i++}}` : x))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (i === 0) return guardarExata(p, ficheiro, jsx);
  const literal = p.replace(/\{\d+\}/g, " ").trim();
  if (!/[A-Za-z]{3}/.test(literal)) return;
  if (!pareceFrase(literal.replace(/\s+/g, " ")) && !/[A-Za-z]{3,} [A-Za-z]/.test(literal)) return;
  if (/^\{\d+\}$/.test(p)) return;
  if (SO_MAIUSCULAS.test(ficheiro) && !/^[A-Z{]/.test(p)) return;
  if (/^(oklch|rgba?|hsla?|var)\(|\b(SELECT|FROM|LIMIT)\b|\dpx\b/.test(p)) return;
  if (!padroes.has(p)) padroes.set(p, ficheiro);
}

// Expande uma expressão em alternativas de texto literal (ou null = variável).
function alternativas(expr) {
  expr = skipParens(expr);
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [[expr.text]];
  if (ts.isConditionalExpression(expr)) {
    const a = alternativas(expr.whenTrue);
    const b = alternativas(expr.whenFalse);
    if (a && b) return [...a, ...b];
  }
  if (ts.isTemplateExpression(expr)) return partesTemplate(expr);
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = alternativas(expr.left) ?? [[null]];
    const b = alternativas(expr.right) ?? [[null]];
    if (a.length * b.length <= 16) return a.flatMap((x) => b.map((y) => [...x, ...y]));
  }
  return null; // variável
}
function skipParensUp(e) {
  while (e && ts.isParenthesizedExpression(e)) e = e.parent;
  return e;
}
function skipParens(e) {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e))
    e = e.expression;
  return e;
}
function partesTemplate(tpl) {
  let variantes = [[tpl.head.text]];
  for (const span of tpl.templateSpans) {
    const alt = alternativas(span.expression);
    const novas = [];
    for (const v of variantes) {
      if (alt && alt.length <= 4) for (const a of alt) novas.push([...v, ...a, span.literal.text]);
      else novas.push([...v, null, span.literal.text]);
    }
    variantes = novas.slice(0, 16);
  }
  return variantes;
}

// Literal com maiúscula inicial e só letras/espaços/pontuação de frase: «Recording», «Cleaning up…».
// Num template conta o início literal: «Downloading model ${n}%».
const pareceTextoDeEstado = (node) =>
  ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
    /^[A-Z][A-Za-z' ]*[a-z][.…]?$/.test(node.text)) ||
  (ts.isTemplateExpression(node) && /^[A-Z][a-z]+ [A-Za-z ]*$/.test(node.head.text));

function contextoTecnico(node) {
  // Sobe até encontrar um contexto que decide: atributo JSX, propriedade, chamada, comparação, tipo.
  let n = node;
  while (n.parent) {
    const p = n.parent;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isImportTypeNode?.(p))
      return true;
    if (ts.isLiteralTypeNode(p) || (ts.isTypeNode?.(p) && !ts.isExpression?.(p))) return true;
    if (ts.isJsxAttribute(p)) {
      const nome = p.name.getText();
      return (
        NOMES_TECNICOS.has(nome) ||
        nome.startsWith("data-") ||
        nome.endsWith("ClassName") ||
        nome.endsWith("Id") ||
        nome.endsWith("Key")
      );
    }
    if (ts.isPropertyAssignment(p) && p.initializer === n) {
      const nome = p.name.getText().replace(/["']/g, "");
      // `status:` costuma ser um valor de enum («idle»), mas também leva a frase de estado mostrada
      // («Recording», «Transcribing…», `ComposerSpeechButton.tsx`): com maiúscula inicial é texto.
      if (nome === "status" && pareceTextoDeEstado(node)) return false;
      return (
        NOMES_TECNICOS.has(nome) ||
        nome.endsWith("ClassName") ||
        nome.endsWith("Id") ||
        nome.endsWith("Key") ||
        nome === "_tag"
      );
    }
    if (ts.isPropertyAssignment(p) && p.name === n) return true;
    if (ts.isElementAccessExpression(p)) return true;
    if (ts.isCaseClause(p)) return true;
    if (
      ts.isBinaryExpression(p) &&
      /^(===|!==|==|!=|in|instanceof)$/.test(p.operatorToken.getText())
    )
      return true;
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      const nome = p.expression.getText().replace(/\s+/g, "");
      return CHAMADAS_TECNICAS.test(nome) || CHAMADAS_TECNICAS.test("new " + nome);
    }
    if (ts.isTaggedTemplateExpression(p)) return true;
    if (
      ts.isJsxExpression(p) ||
      ts.isReturnStatement(p) ||
      ts.isVariableDeclaration(p) ||
      ts.isArrayLiteralExpression(p)
    )
      return false;
    n = p;
  }
  return false;
}

function visitarJsxFilhos(el, ficheiro) {
  // Corre de filhos de texto/expressão consecutivos (no DOM ficam irmãos dentro do mesmo elemento).
  let corrida = [];
  const fechar = () => {
    if (corrida.length === 0) return;
    const temExpr = corrida.some((c) => !ts.isJsxText(c));
    if (!temExpr) {
      for (const c of corrida) guardarExata(c.text, ficheiro, true);
    } else {
      let variantes = [[]];
      for (const c of corrida) {
        if (ts.isJsxText(c)) variantes = variantes.map((v) => [...v, c.text]);
        else if (c.expression) {
          const alt = alternativas(c.expression);
          const novas = [];
          for (const v of variantes) {
            if (alt && alt.length <= 4) for (const a of alt) novas.push([...v, ...a]);
            else novas.push([...v, null]);
          }
          variantes = novas.slice(0, 16);
        }
      }
      for (const v of variantes) guardarPadrao(v, ficheiro, true);
      // E cada texto isolado (quando a expressão é um elemento, o texto fica sozinho no nó).
      for (const c of corrida) if (ts.isJsxText(c)) guardarExata(c.text, ficheiro, true);
    }
    corrida = [];
  };
  for (const c of el.children) {
    if (ts.isJsxText(c)) {
      if (c.text.trim() === "" && c.text.includes("\n")) continue;
      corrida.push(c);
    } else if (
      ts.isJsxExpression(c) &&
      c.expression &&
      !ts.isJsxElement(skipParens(c.expression)) &&
      !ts.isJsxFragment(skipParens(c.expression))
    ) {
      // Expressões com JSX dentro (&&, map) não são texto: fecham a corrida.
      if (/<[A-Za-z]/.test(c.expression.getText())) fechar();
      else corrida.push(c);
    } else fechar();
  }
  fechar();
}

function visitar(node, ficheiro) {
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) visitarJsxFilhos(node, ficheiro);
  if (
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
    !contextoTecnico(node)
  ) {
    guardarExata(node.text, ficheiro);
  }
  // Concatenação com `+` que tenha texto: «"Queue follow-ups… " + (cond ? `…` : `…`)».
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    !(
      ts.isBinaryExpression(skipParensUp(node.parent)) &&
      skipParensUp(node.parent).operatorToken.kind === ts.SyntaxKind.PlusToken
    ) &&
    !contextoTecnico(node)
  ) {
    const alt = alternativas(node);
    if (alt && alt.some((v) => v.some((x) => typeof x === "string" && /[A-Za-z]{3}/.test(x)))) {
      for (const v of alt) guardarPadrao(v, ficheiro);
    }
  }
  if (ts.isTemplateExpression(node) && !ts.isTemplateSpan(node.parent) && !contextoTecnico(node)) {
    for (const v of partesTemplate(node)) guardarPadrao(v, ficheiro);
  }
  ts.forEachChild(node, (c) => visitar(c, ficheiro));
}

function listar(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listar(p));
    // No Windows os caminhos vêm com «\»: as regras e o JSON usam «/».
    else if (/\.(tsx?|mts)$/.test(e.name) && !IGNORAR_FICHEIRO.test(p.replaceAll(path.sep, "/")))
      out.push(p);
  }
  return out;
}

for (const f of FONTES.flatMap(listar)) {
  const rel = path.relative(raiz, f).replaceAll(path.sep, "/");
  const src = ts.createSourceFile(
    f,
    fs.readFileSync(f, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  visitar(src, rel);
}

// Nomes dos comandos de atalhos: gerados em runtime a partir do id («thread.jumpTo1» → «Thread: Jump To1»),
// com a mesma regra de `commandLabel` em `components/settings/KeybindingsSettings.logic.ts` (Node 26 lê o .ts).
{
  const { STATIC_KEYBINDING_COMMANDS } = await import(
    NodeURL.pathToFileURL(path.join(raiz, "packages/contracts/src/keybindings.ts")).href
  );
  const titulo = (seg) =>
    seg
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((p) => p.slice(0, 1).toUpperCase() + p.slice(1))
      .join(" ");
  const origem = "apps/web/src/components/settings/KeybindingsSettings.logic.ts";
  for (const comando of STATIC_KEYBINDING_COMMANDS) {
    const rotulo = String(comando).split(".").map(titulo).join(": ");
    if (!exatas.has(rotulo)) exatas.set(rotulo, origem);
  }
}

const ordenar = (m) =>
  [...m.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
    .map(([texto, ficheiro]) => ({ texto, ficheiro }));
const saida = { exatas: ordenar(exatas), padroes: ordenar(padroes) };
fs.writeFileSync(
  path.join(raiz, "joca/i18n/frases-en.json"),
  JSON.stringify(saida, null, 2) + "\n",
);
console.log(`exatas=${saida.exatas.length} padroes=${saida.padroes.length}`);

// Marca em qualquer língua: só as frases de interface com «T3» (a camada troca-as por «Joca Studio») ou
// com «thread» (passa a «chat»).
const TROCADAS = /\bT3\b|\b[Tt]hreads?\b/;
const comT3 = (lista) =>
  Object.fromEntries(lista.filter((f) => TROCADAS.test(f.texto)).map((f) => [f.texto, f.texto]));
// Frases com «T3» que o extrator não vê: mensagens do servidor que chegam ao ecrã e literais pt-PT do
// código nosso (`apps/web/src/joca/sidebar/`, fora da extração). Medidas no ecrã (vaga 3, frente texto).
// Vaga 9: as frases da barra passaram a inglês (C10) — entram as inglesas; as pt-PT ficam para a versão antiga.
const MARCA_MANUAL = {
  exatas: [
    "T3 refused the change. The reason is in the notice, in the corner of the screen.",
    "T3 refused the new folder. The reason is in the notice, in the corner of the screen.",
    "O T3 recusou a alteração. O motivo está no aviso, no canto do ecrã.",
    "O T3 recusou a pasta nova. O motivo está no aviso, no canto do ecrã.",
  ],
  padroes: [
    "T3 refused to create the project: {0}",
    "O T3 recusou criar o projeto: {0}",
    // apps/server/src/project/ManagedProjectFolders.ts
    "Threads without a project are off because the T3 home {0} is inside the Git repository {1}. If that repository was created by mistake, move {1}/.git out of the way; otherwise point T3CODE_HOME (or --base-dir) at a folder outside it. Then restart T3 Code.",
  ],
};
const identidade = (lista) => Object.fromEntries(lista.map((f) => [f, f]));
// Catálogo do GT (gt`…` e <T>, T3 de dez): o inglês vive em `apps/web/src/i18n/translations/en.json`, fora do
// código que este extrator lê. Mensagem com variáveis = padrão; cada pedaço com «T3» conta também sozinho,
// porque no JSX a variável parte o texto em nós diferentes.
const catalogoGt = JSON.parse(
  fs.readFileSync(path.join(raiz, "apps/web/src/i18n/translations/en.json"), "utf8"),
);
const limpar = (t) => t.replace(/\s+/g, " ").trim();
const gtExatas = new Set();
const gtPadroes = new Set();
const ehVariavel = (p) => Array.isArray(p) && p.length === 1 && typeof p[0] === "string";
const ehRamo = (p) => Array.isArray(p) && /^(plural|select|selectordinal)$/.test(String(p[1]));
/**
 * The texts a message can put in one node of the page: a variable is `{name}`, each branch is its own
 * text, and an element (`<span>`, `<Var>` inside a `<T>`) ends one node and starts another.
 */
function nos(no) {
  if (typeof no === "string") return { textos: [no], soltos: [] };
  if (ehVariavel(no)) return { textos: [`{${no[0]}}`], soltos: [] };
  if (ehRamo(no)) {
    const ramos = Object.values(no[2]).map(nos);
    return { textos: ramos.flatMap((r) => r.textos), soltos: ramos.flatMap((r) => r.soltos) };
  }
  if (Array.isArray(no)) {
    let textos = [""];
    const soltos = [];
    for (const parte of no) {
      if (parte && typeof parte === "object" && !Array.isArray(parte)) {
        const dentro = parte.c === undefined ? null : nos(parte.c);
        if (dentro) soltos.push(...dentro.textos, ...dentro.soltos);
        Object.values(parte.d?.b ?? {}).forEach((ramo) => soltos.push(...nos(ramo).textos));
        soltos.push(...textos);
        textos = [""];
        continue;
      }
      const r = nos(parte);
      soltos.push(...r.soltos);
      textos = textos.flatMap((t) => r.textos.map((u) => t + u)).slice(0, 16);
    }
    return { textos, soltos };
  }
  if (no && typeof no === "object") {
    const ramos = Object.values(no.d?.b ?? {}).map(nos);
    const dentro = no.c === undefined ? { textos: [], soltos: [] } : nos(no.c);
    return {
      textos: [...dentro.textos, ...ramos.flatMap((r) => r.textos)],
      soltos: [...dentro.soltos, ...ramos.flatMap((r) => r.soltos)],
    };
  }
  return { textos: [], soltos: [] };
}
for (const mensagem of Object.values(catalogoGt)) {
  const { textos, soltos } = nos(mensagem);
  for (const texto of [...textos, ...soltos].map(limpar)) {
    if (!TROCADAS.test(texto) || !/[A-Za-z]{2}/.test(texto.replace(/\{\w+\}/g, ""))) continue;
    const nomes = [];
    const padrao = texto.replace(/\{(\w+)\}/g, (_, nome) => {
      if (!nomes.includes(nome)) nomes.push(nome);
      return `{${nomes.indexOf(nome)}}`;
    });
    (nomes.length ? gtPadroes : gtExatas).add(padrao);
  }
}
const marca = {
  exatas: {
    "Joca Studio T3": "Joca Studio T3",
    ...comT3(saida.exatas),
    ...identidade([...gtExatas]),
    ...identidade(MARCA_MANUAL.exatas),
  },
  padroes: {
    ...comT3(saida.padroes),
    ...identidade([...gtPadroes]),
    ...identidade(MARCA_MANUAL.padroes),
  },
};
fs.writeFileSync(
  path.join(raiz, "apps/web/src/joca/i18n/marca-en.json"),
  JSON.stringify(marca, null, 2) + "\n",
);
