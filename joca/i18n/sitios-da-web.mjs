// Joca Studio: os sítios da web que mostram um valor com nome de conteúdo (título, nome, caminho, texto…).
// A camada (`apps/web/src/joca/i18n/camada.ts`) só vê o texto já no ecrã e não sabe de quem é: cada sítio diz
// que é de uma pessoa ou de um programa (`data-joca-sem-traducao`), ou está em `textos-da-app.txt`.
// Uso, na raiz: `node joca/i18n/sitios-da-web.mjs` lista os que faltam decidir.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const raiz = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");
const require = NodeModule.createRequire(import.meta.url);
const tsDir = NodeFS.readdirSync(NodePath.join(raiz, "node_modules/.pnpm"))
  .filter((d) => d.startsWith("typescript@"))
  .sort()
  .pop();
const ts = require(NodePath.join(raiz, "node_modules/.pnpm", tsDir, "node_modules/typescript"));
const SRC = NodePath.join(raiz, "apps/web/src");

const ATRIBUTOS = new Set(["placeholder", "title", "aria-label", "aria-description", "alt"]);
/** O último nome da expressão: `thread.title`, `props.projectName`, `useThreadTitle(…)`. */
const DE_PESSOA =
  /^(title|name|nome|path|text|texto|content|contents|prompt|url|host|login|repository|note|notes|body|command|alt|author|publisher|email|objective|disse|ouve|task|said|correction|excerpt|snippet|output|filePath|refName|workspaceRoot|nameWithOwner|appName|displayName|threadName|projectName|fileName|branch|headBranch|baseBranch|threadBranch|currentBranch)$|[a-z](Title|Titulo|DisplayTitle|ProjectTitle|Branch|FileName|ProjectName|FilePath)$/;
const DONO_DE_ROTULO =
  /^(environment|machine|project|folder|profile|device|link|entry|thread|accessibility)$/i;
// Resolvem uma frase da app.
const DA_APP = new Set([
  "gt",
  "m",
  "msg",
  "resolve",
  "messages",
  "resolveMessage",
  "searchableSetting",
]);
const SEM_TRADUCAO = new Set(["pre", "code", "textarea", "ChatMarkdown", "TooltipPath", "Dado"]);
const MARCAS = new Set([
  "dir",
  "isName",
  "data-joca-sem-traducao",
  "data-markdown-copy",
  "data-line",
]);
const SEM_MARCA_POSSIVEL = new Set(["T", "Var", "Num", "Branch", "Plural", "title"]);
// Mostram frases da app: quem lhes dá um nome tem de o marcar (`title={<span data-joca-sem-traducao>…`).
// Os outros componentes marcam eles o que mostram.
const DE_FRASES = new Set([
  "SettingsRow",
  "SettingsSection",
  "FoldedSettingsSection",
  "SettingsSearchTarget",
  "SharedTooltipTrigger",
  "TimelineSystemDivider",
  "StandalonePageHeader",
  "PageEmptyState",
  "PageEmptyTile",
]);
const DE_COMPONENTE = /^(title|label|description|detail)$/;

const listar = (d, extensoes = /\.tsx$/) =>
  NodeFS.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = NodePath.join(d, e.name);
    if (e.isDirectory()) return listar(p, extensoes);
    return extensoes.test(e.name) && !/\.(test|browser|stories)\./.test(e.name) ? [p] : [];
  });

// As duas passagens leem quase os mesmos ficheiros, e analisá-los é o que demora.
const lidos = new Map();
function ler(ficheiro) {
  let sf = lidos.get(ficheiro);
  if (!sf) {
    sf = ts.createSourceFile(
      ficheiro,
      NodeFS.readFileSync(ficheiro, "utf8"),
      { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone },
      true,
      ficheiro.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    lidos.set(ficheiro, sf);
  }
  return sf;
}

/** As constantes do ficheiro com um só valor, para seguir um nome até ao que ele é. */
function constantesDe(sf) {
  const constantes = new Map();
  const repetidas = new Set();
  const recolher = (no) => {
    if (ts.isVariableDeclaration(no) && ts.isIdentifier(no.name) && no.initializer) {
      if (constantes.has(no.name.text)) repetidas.add(no.name.text);
      constantes.set(no.name.text, no.initializer);
    }
    ts.forEachChild(no, recolher);
  };
  recolher(sf);
  for (const nome of repetidas) constantes.delete(nome);
  return constantes;
}

const nomeFinal = (no) =>
  ts.isIdentifier(no)
    ? no.text
    : ts.isPropertyAccessExpression(no)
      ? no.name.text
      : ts.isCallExpression(no)
        ? nomeFinal(no.expression)
        : "";

/** Os valores que a expressão pode mostrar, através de `? :`, `??`, `&&`, `.trim()` e de constantes locais. */
function folhas(no, constantes, fundo = 0) {
  if (!no) return [];
  if (ts.isParenthesizedExpression(no) || ts.isAsExpression(no) || ts.isNonNullExpression(no)) {
    return folhas(no.expression, constantes, fundo);
  }
  if (ts.isConditionalExpression(no)) {
    return [...folhas(no.whenTrue, constantes, fundo), ...folhas(no.whenFalse, constantes, fundo)];
  }
  if (ts.isBinaryExpression(no)) {
    const direita = folhas(no.right, constantes, fundo);
    return no.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      ? direita
      : [...folhas(no.left, constantes, fundo), ...direita];
  }
  if (ts.isCallExpression(no)) {
    const nome = nomeFinal(no.expression);
    if (DA_APP.has(nome)) return [];
    if (
      ts.isPropertyAccessExpression(no.expression) &&
      /^(trim|slice|join|filter|replace|replaceAll|toUpperCase|at)$/.test(nome)
    ) {
      return folhas(no.expression.expression, constantes, fundo);
    }
    return [no];
  }
  if (ts.isArrayLiteralExpression(no)) {
    return no.elements.flatMap((element) => folhas(element, constantes, fundo));
  }
  // «`Start ${title}`»: a camada vê uma só frase, e um padrão dela pode apanhá-la pelo nome.
  if (ts.isTemplateExpression(no)) {
    return no.templateSpans.flatMap((span) => folhas(span.expression, constantes, fundo));
  }
  if (ts.isIdentifier(no) && fundo < 4 && constantes.has(no.text)) {
    return folhas(constantes.get(no.text), constantes, fundo + 1);
  }
  return ts.isIdentifier(no) || ts.isPropertyAccessExpression(no) ? [no] : [];
}

function eDePessoa(no) {
  const nome = nomeFinal(no);
  if (ts.isPropertyAccessExpression(no)) {
    const dono = nomeFinal(no.expression);
    if (DA_APP.has(dono)) return false;
    if (nome === "label") return DONO_DE_ROTULO.test(dono);
    // A palette row's description is the app's words or a name: the row marks it either way.
    if (nome === "description") {
      return dono === "item" && /CommandPalette/.test(no.getSourceFile().fileName);
    }
  }
  return DE_PESSOA.test(nome);
}

const nomeDoElemento = (abertura) => abertura.tagName.getText();
const temMarca = (abertura, atributo) =>
  abertura.attributes.properties.some((a) => {
    if (!ts.isJsxAttribute(a)) return /data-joca-sem-traducao|linkProps/.test(a.getText());
    const nome = a.name.getText();
    const valor = a.initializer?.getText() ?? "";
    if (MARCAS.has(nome)) return atributo || valor !== '"atributos"';
    // `TooltipPath` marks the path itself, and splits it by folder only when it gets plain text.
    if (nome === "variant") return atributo && valor === '"path"';
    if (nome === "render")
      return /^\{\s*<\w+\s[^>]*\b(dir|data-joca-sem-traducao)[=\s]/.test(valor);
    return nome === "className" && valor.includes("chat-markdown");
  });

/** Um valor com texto colado (`Delete {name}?`) faz parte de uma frase, que a camada só vê inteira. */
function temTextoAoLado(expressao) {
  const irmaos = expressao.parent.children;
  const visiveis = irmaos.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
  const i = visiveis.indexOf(expressao);
  return [visiveis[i - 1], visiveis[i + 1]].some(
    (c) =>
      c &&
      (ts.isJsxText(c) ||
        (ts.isJsxExpression(c) &&
          c.expression !== undefined &&
          (ts.isStringLiteral(c.expression) || eDePessoa(c.expression)))),
  );
}

/** Todos os sítios com nome de conteúdo que não estão marcados. */
export function sitios() {
  const achados = [];
  for (const ficheiro of listar(SRC)) {
    const sf = ler(ficheiro);
    const constantes = constantesDe(sf);

    const visitar = (no, marcado) => {
      let dentro = marcado;
      if (ts.isJsxElement(no) || ts.isJsxSelfClosingElement(no)) {
        const abertura = ts.isJsxElement(no) ? no.openingElement : no;
        const nome = nomeDoElemento(abertura);
        const zona = marcado || SEM_TRADUCAO.has(nome) || temMarca(abertura, false);
        for (const a of zona ? [] : abertura.attributes.properties) {
          if (!ts.isJsxAttribute(a)) continue;
          const atributo = a.name.getText();
          if (DE_FRASES.has(nome) && DE_COMPONENTE.test(atributo)) {
            if (!temMarca(abertura, true)) registar(a.initializer?.expression, abertura);
          } else if (
            (atributo.startsWith("aria-") || /^[a-z]/.test(nome)) &&
            ATRIBUTOS.has(atributo) &&
            !temMarca(abertura, true)
          ) {
            registar(a.initializer?.expression, abertura);
          }
        }
        dentro = zona;
        if (!zona && ts.isJsxElement(no) && !SEM_MARCA_POSSIVEL.has(nome)) {
          for (const c of no.children) {
            if (ts.isJsxExpression(c) && !temTextoAoLado(c)) registar(c.expression, abertura);
          }
        }
      }
      ts.forEachChild(no, (c) => visitar(c, dentro));
    };
    const registar = (expressao, abertura) => {
      for (const folha of folhas(expressao, constantes)) {
        if (!eDePessoa(folha)) continue;
        achados.push({
          ficheiro: NodePath.relative(SRC, ficheiro).replaceAll("\\", "/"),
          linha: sf.getLineAndCharacterOfPosition(abertura.getStart()).line + 1,
          valor: folha.getText().replace(/\s+/g, " "),
          elemento: nomeDoElemento(abertura),
        });
      }
    };
    visitar(sf, false);
  }
  return achados;
}

// Os textos passados como argumento (avisos no canto, confirmações, menus, paleta, notificações do sistema).
// Avisos e notificações não se traduzem no ecrã: a frase da app chega traduzida (`gt`, `textoDoEcra`).
// Um nome num menu diz que o é (`labelIsName`, `titleIsName`); o resto está em `argumentos-tal-como-estao.txt`.
// Um texto que entra por parâmetro (`avisarFalha(title, …)`) decide-se em quem chama a função.

const TIPOS_DE_AVISO = new Set(["error", "warning", "success", "info", "loading"]);
// Quem traduz ao chamar: a frase já sai na língua da pessoa.
const TRADUZ =
  /^(m|msg|gt|resolve|messages|resolveMessage|resolveNow|getMessages|readMessages|textoDoEcra)$/;
const TRADUTORES = /^(m|gt|resolve|messages|resolveMessage|resolveNow|readMessages|getMessages)$/;
const COMPARACAO = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.LessThanEqualsToken,
]);
const TEM_LETRAS = /\p{L}{2}/u;

const semInvolucro = (no) =>
  ts.isParenthesizedExpression(no) ||
  ts.isAsExpression(no) ||
  ts.isSatisfiesExpression(no) ||
  ts.isNonNullExpression(no) ||
  ts.isAwaitExpression(no)
    ? semInvolucro(no.expression)
    : no;

/** Onde um nome de parâmetro ou de variável liga `procurado`: `[]`, ou o caminho na desestruturação. */
function ligaNome(nome, procurado) {
  if (ts.isIdentifier(nome)) return nome.text === procurado ? [] : null;
  for (const e of ts.isObjectBindingPattern(nome) ? nome.elements : []) {
    const resto = ligaNome(e.name, procurado);
    if (resto) return [(e.propertyName ?? e.name).getText(), ...resto];
  }
  return null;
}

/** O valor de um nome no âmbito que o usa; um parâmetro não o tem à vista. */
function valorNoAmbito(no) {
  for (let p = no.parent; p; p = p.parent) {
    if (ts.isFunctionLike(p) && p.parameters.some((q) => ligaNome(q.name, no.text))) return null;
    if (!ts.isBlock(p) && !ts.isSourceFile(p) && !ts.isCaseClause(p)) continue;
    for (const instrucao of p.statements) {
      if (!ts.isVariableStatement(instrucao)) continue;
      const declaracao = instrucao.declarationList.declarations.find(
        (d) => ts.isIdentifier(d.name) && d.name.text === no.text,
      );
      if (declaracao) return declaracao.initializer ?? null;
    }
  }
  return null;
}

/** Uma chamada que recebe o tradutor devolve a frase traduzida: `thrownErrorMessage(erro, m)`. */
function jaTraduzido(expressao, fundo = 0) {
  const no = semInvolucro(expressao);
  if (ts.isPropertyAccessExpression(no) || ts.isElementAccessExpression(no)) {
    return jaTraduzido(no.expression, fundo);
  }
  if (ts.isIdentifier(no) && fundo < 4) {
    const valor = valorNoAmbito(no);
    return valor !== null && jaTraduzido(valor, fundo + 1);
  }
  return (
    ts.isCallExpression(no) &&
    (TRADUZ.test(nomeFinal(semInvolucro(no.expression))) ||
      no.arguments.some((a) => TRADUTORES.test(nomeFinal(semInvolucro(a)))))
  );
}

/** Os valores de um argumento que ninguém traduziu: cada um tem de ter dono. */
/** Os `<T>` com «thread» ou «T3»: em inglês o GT mostra-os como estão escritos. */
function tComPalavrasDoT3(no) {
  const achados = [];
  const visitar = (atual) => {
    if (ts.isJsxElement(atual) && nomeDoElemento(atual.openingElement) === "T") {
      const textos = [];
      const ler = (filho) => {
        if (ts.isJsxText(filho)) textos.push(filho.text);
        ts.forEachChild(filho, ler);
      };
      ler(atual);
      if (/\bthreads?\b|\bT3\b/i.test(textos.join(" "))) achados.push(atual);
      return;
    }
    ts.forEachChild(atual, visitar);
  };
  visitar(no);
  return achados;
}

function folhasDeArgumento(expressao, fundo = 0) {
  if (!expressao) return [];
  const no = semInvolucro(expressao);
  const seguir = (outro) => folhasDeArgumento(outro, fundo);
  if (ts.isJsxElement(no) || ts.isJsxFragment(no)) return tComPalavrasDoT3(no);
  if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) {
    return TEM_LETRAS.test(no.text) ? [no] : [];
  }
  if (ts.isTemplateExpression(no)) {
    const fixo = [no.head.text, ...no.templateSpans.map((s) => s.literal.text)].join(" ");
    return TEM_LETRAS.test(fixo) ? [no] : no.templateSpans.flatMap((s) => seguir(s.expression));
  }
  if (ts.isTaggedTemplateExpression(no)) return TRADUZ.test(nomeFinal(no.tag)) ? [] : [no];
  if (ts.isConditionalExpression(no)) return [...seguir(no.whenTrue), ...seguir(no.whenFalse)];
  if (ts.isBinaryExpression(no)) {
    if (COMPARACAO.has(no.operatorToken.kind)) return [];
    const direita = seguir(no.right);
    return no.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      ? direita
      : [...seguir(no.left), ...direita];
  }
  if (ts.isArrayLiteralExpression(no)) {
    return no.elements.flatMap((e) => seguir(ts.isSpreadElement(e) ? e.expression : e));
  }
  if (ts.isCallExpression(no)) {
    const chamado = semInvolucro(no.expression);
    const nome = nomeFinal(chamado);
    // It shows the failure's own text, or the hint: the hint is the caller's to translate.
    if (nome === "readableFailure") return seguir(no.arguments[1]);
    if (jaTraduzido(no)) return [];
    if (ts.isPropertyAccessExpression(chamado)) {
      if (/^(trim|slice|join|replace|replaceAll|toUpperCase|at|filter)$/.test(nome)) {
        return seguir(chamado.expression);
      }
      const corpo = no.arguments[0];
      if (nome === "map" && corpo && ts.isArrowFunction(corpo) && !ts.isBlock(corpo.body)) {
        return seguir(corpo.body);
      }
    }
    return [no];
  }
  if (ts.isIdentifier(no)) {
    if (no.text === "undefined") return [];
    const valor = valorNoAmbito(no);
    return valor && fundo < 4 && !ts.isArrowFunction(valor)
      ? folhasDeArgumento(valor, fundo + 1)
      : [no];
  }
  if (!ts.isPropertyAccessExpression(no) && !ts.isElementAccessExpression(no)) return [];
  return jaTraduzido(no) ? [] : [no];
}

const propriedade = (objeto, nome) =>
  objeto.properties.find(
    (p) =>
      (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
      p.name.getText() === nome,
  );
const valorDe = (p) => p && (ts.isShorthandPropertyAssignment(p) ? p.name : p.initializer);

function dentroDeAviso(no) {
  for (let p = no.parent, i = 0; p && i < 8; p = p.parent, i++) {
    if (ts.isCallExpression(p) && /toast/i.test(p.expression.getText())) return true;
  }
  return false;
}

/** A marca escrita no objeto, ou num `...(x ? { marca: true } : {})`. */
const temMarcaDeNome = (objeto, marca) =>
  objeto.properties.some((p) =>
    ts.isSpreadAssignment(p) ? p.expression.getText().includes(marca) : p.name.getText() === marca,
  );

const eOpcoesDeAviso = (objeto) => {
  const tipo = valorDe(propriedade(objeto, "type"));
  return tipo !== undefined && ts.isStringLiteral(tipo) && TIPOS_DE_AVISO.has(tipo.text);
};

/** Os argumentos de um nó: `[sítio, expressão]`. `ficheiro` diz se ali se fazem menus ou a paleta. */
function argumentosDe(no, { temMenus, temPaleta }) {
  if (ts.isObjectLiteralExpression(no)) {
    const pares = [];
    const juntar = (sitio, nome) => {
      const valor = valorDe(propriedade(no, nome));
      if (valor) pares.push([`${sitio} ${nome}`, valor]);
    };
    if (eOpcoesDeAviso(no) || dentroDeAviso(no)) {
      juntar("aviso", "title");
      juntar("aviso", "description");
    } else if (temPaleta && (propriedade(no, "searchTerms") || propriedade(no, "kind"))) {
      if (!temMarcaDeNome(no, "titleIsName")) juntar("paleta", "title");
      juntar("paleta", "description");
    } else if (temMenus && propriedade(no, "id") && propriedade(no, "label")) {
      if (!temMarcaDeNome(no, "labelIsName")) juntar("menu", "label");
      juntar("menu", "detail");
    }
    return pares;
  }
  if (ts.isNewExpression(no) && no.expression.getText() === "Notification") {
    const [titulo, opcoes] = no.arguments ?? [];
    const corpo =
      opcoes && ts.isObjectLiteralExpression(opcoes) && valorDe(propriedade(opcoes, "body"));
    return [["notificação title", titulo], ...(corpo ? [["notificação body", corpo]] : [])];
  }
  if (ts.isCallExpression(no)) {
    const nome = nomeFinal(no.expression);
    const [primeiro] = no.arguments;
    if (/^(requestConfirmDialog|requestChoiceDialog|confirm)$/.test(nome)) {
      return no.expression.getText() === "window.confirm" ? [] : [["confirmação", primeiro]];
    }
    // Traduzir à mão o nome de uma pessoa é o mesmo engano que a camada faz.
    if (/^(textoDoEcra|inPortuguese)$/.test(nome)) {
      return folhasDeArgumento(primeiro).some(eDePessoa) ? [["tradução à mão", primeiro]] : [];
    }
    if (nome === "showNotice" && primeiro && ts.isObjectLiteralExpression(primeiro)) {
      return ["title", "body"].map((campo) => [
        `notificação ${campo}`,
        valorDe(propriedade(primeiro, campo)),
      ]);
    }
  }
  return [];
}

let todasAsFontes = null;
const fontes = () => (todasAsFontes ??= listar(SRC, /\.tsx?$/).map(ler));
const relativoDe = (sf) => NodePath.relative(SRC, sf.fileName).replaceAll("\\", "/");

function nomeDaFuncao(funcao) {
  if ((ts.isFunctionDeclaration(funcao) || ts.isMethodDeclaration(funcao)) && funcao.name) {
    return funcao.name.getText();
  }
  let pai = funcao.parent;
  if (ts.isCallExpression(pai) && /^use(Callback|EffectEvent)$/.test(nomeFinal(pai.expression))) {
    pai = pai.parent;
  }
  return (ts.isVariableDeclaration(pai) || ts.isPropertyAssignment(pai)) &&
    ts.isIdentifier(pai.name)
    ? pai.name.text
    : null;
}

/** As funções à volta, para uma decisão não valer na mesma expressão de outro sítio do ficheiro. */
function ondeFica(no) {
  const nomes = [];
  for (let p = no.parent; p; p = p.parent) {
    const nome = ts.isFunctionLike(p) ? nomeDaFuncao(p) : null;
    if (nome) nomes.unshift(nome);
  }
  return nomes.join(".") || "módulo";
}

/** A folha é um parâmetro (ou parte dele)? De que função, em que posição e com que caminho. */
function parametroDe(folha) {
  const cadeia = [];
  let raizDaFolha = folha;
  while (ts.isPropertyAccessExpression(raizDaFolha) || ts.isNonNullExpression(raizDaFolha)) {
    if (ts.isPropertyAccessExpression(raizDaFolha)) cadeia.unshift(raizDaFolha.name.text);
    raizDaFolha = raizDaFolha.expression;
  }
  if (!ts.isIdentifier(raizDaFolha)) return null;
  const procurado = raizDaFolha.text;
  for (let p = folha.parent; p; p = p.parent) {
    if (ts.isFunctionLike(p)) {
      for (const [indice, parametro] of p.parameters.entries()) {
        const caminho = ligaNome(parametro.name, procurado);
        if (caminho) return { funcao: p, indice, caminho: [...caminho, ...cadeia] };
      }
    }
    if (!ts.isBlock(p) && !ts.isSourceFile(p) && !ts.isCaseClause(p)) continue;
    for (const instrucao of p.statements) {
      if (!ts.isVariableStatement(instrucao)) continue;
      for (const d of instrucao.declarationList.declarations) {
        const caminho = ligaNome(d.name, procurado);
        if (!caminho) continue;
        // `const { title } = props;` is the parameter under another name.
        const origem = caminho.length && d.initializer ? parametroDe(d.initializer) : null;
        return origem && { ...origem, caminho: [...origem.caminho, ...caminho, ...cadeia] };
      }
    }
  }
  return null;
}

const eExportada = (funcao) => {
  const declaracao = ts.isFunctionDeclaration(funcao)
    ? funcao
    : ts.findAncestor(funcao, ts.isVariableStatement);
  return (
    declaracao?.parent.kind === ts.SyntaxKind.SourceFile &&
    declaracao.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true
  );
};

const semExtensao = (ficheiro) => NodePath.resolve(ficheiro).replace(/\.tsx?$/, "");

/** O ficheiro da app, sem extensão, que um import traz; `null` se vem de um pacote. */
function alvoDe(sf, importacao) {
  const de = ts.isImportDeclaration(importacao) ? importacao.moduleSpecifier.text : "";
  if (!/^[.~]/.test(de)) return null;
  const alvo = de.startsWith("~/")
    ? NodePath.join(SRC, de.slice(2))
    : NodePath.join(NodePath.dirname(sf.fileName), de);
  return NodePath.resolve(alvo);
}

function importa(sf, nome, origem) {
  return sf.statements.some((i) => {
    if (alvoDe(sf, i) !== semExtensao(origem)) return false;
    const ligados = i.importClause?.namedBindings;
    return (
      !!ligados && ts.isNamedImports(ligados) && ligados.elements.some((e) => e.name.text === nome)
    );
  });
}

/** O ficheiro, os que o importam e os que ele importa: por onde uma função dada como valor anda. */
function vizinhos(origem) {
  const dela = semExtensao(origem.fileName);
  const traz = new Set(origem.statements.map((i) => alvoDe(origem, i)));
  return new Set(
    fontes().filter(
      (sf) =>
        sf === origem ||
        traz.has(semExtensao(sf.fileName)) ||
        sf.statements.some((i) => alvoDe(sf, i) === dela),
    ),
  );
}

/** Identificadores que só declaram ou citam o nome, sem dar a função a ninguém. */
function soCita(no) {
  const p = no.parent;
  return (
    ((ts.isFunctionDeclaration(p) ||
      ts.isVariableDeclaration(p) ||
      ts.isParameter(p) ||
      ts.isBindingElement(p) ||
      ts.isPropertyAssignment(p) ||
      ts.isPropertyAccessExpression(p)) &&
      p.name === no) ||
    ts.isImportSpecifier(p) ||
    ts.isExportSpecifier(p) ||
    ts.isTypeQueryNode(p) ||
    ts.isPropertySignature(p) ||
    ts.isJsxAttribute(p) ||
    ts.isJsxClosingElement(p) ||
    // Os `[dependências]` de um hook.
    (ts.isArrayLiteralExpression(p) &&
      ts.isCallExpression(p.parent) &&
      /^use[A-Z]/.test(nomeFinal(p.parent.expression)))
  );
}

/** Quem chama a função; `aDaOutro` quando ela também é passada como valor, e aí não se sabe tudo. */
function usosDe(funcao, nome) {
  const origem = funcao.getSourceFile();
  const chamadas = [];
  const outrosNomes = new Set([nome]);
  let aDaOutro = false;
  const visitar = (no) => {
    if (ts.isIdentifier(no) && no.text === nome && !soCita(no)) {
      const p = no.parent;
      if (ts.isCallExpression(p) && p.expression === no) chamadas.push(p);
      else if ((ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p)) && p.tagName === no) {
        chamadas.push(p);
      } else {
        aDaOutro = true;
        if (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) {
          outrosNomes.add(p.parent.name.getText());
        } else if (ts.isPropertyAssignment(p)) outrosNomes.add(p.name.getText());
      }
    }
    ts.forEachChild(no, visitar);
  };
  if (eExportada(funcao)) {
    visitar(origem);
    for (const sf of fontes()) {
      if (sf !== origem && sf.text.includes(nome) && importa(sf, nome, origem.fileName))
        visitar(sf);
    }
  } else {
    // Uma função de dentro só se chama no bloco onde nasce.
    visitar(ts.findAncestor(funcao.parent, (p) => ts.isBlock(p) || ts.isSourceFile(p)));
  }
  return { chamadas, aDaOutro, outrosNomes };
}

/** `run(…)` num ficheiro com uma função `run` sua chama essa, não a que se procura. */
const temFuncaoPropria = (sf, nome) =>
  new RegExp(
    `\\bfunction ${nome}\\b|\\bconst ${nome} = (?:async )?(?:\\(|use(?:Callback|EffectEvent)\\b)`,
  ).test(sf.text);

let chamadasPorNome;
/** Todas as chamadas da app, pelo último nome de quem é chamado. */
function chamadasDe(nomes) {
  if (!chamadasPorNome) {
    chamadasPorNome = new Map();
    const visitar = (no) => {
      if (ts.isCallExpression(no)) {
        const nome = nomeFinal(no.expression);
        if (!chamadasPorNome.has(nome)) chamadasPorNome.set(nome, []);
        chamadasPorNome.get(nome).push(no);
      }
      ts.forEachChild(no, visitar);
    };
    fontes().forEach(visitar);
  }
  return [...nomes].flatMap((nome) => chamadasPorNome.get(nome) ?? []);
}

/** O valor em `caminho` dentro de um argumento; `resto` é o que não se vê num objeto escrito ali. */
function descer(expressao, caminho) {
  let atual = expressao;
  for (const [i, parte] of caminho.entries()) {
    let objeto = semInvolucro(atual);
    if (ts.isIdentifier(objeto)) objeto = semInvolucro(valorNoAmbito(objeto) ?? objeto);
    if (!ts.isObjectLiteralExpression(objeto)) {
      return { no: semInvolucro(atual), resto: caminho.slice(i) };
    }
    const valor = valorDe(propriedade(objeto, parte));
    if (!valor) return null;
    atual = valor;
  }
  return { no: atual, resto: [] };
}

function argumentoDe(chamada, indice, caminho) {
  if (ts.isCallExpression(chamada)) {
    const dado = chamada.arguments[indice];
    return dado ? descer(dado, caminho) : null;
  }
  const atributo = chamada.attributes.properties.find(
    (a) => ts.isJsxAttribute(a) && a.name.getText() === caminho[0],
  );
  const valor = atributo?.initializer;
  const dado = valor && ts.isJsxExpression(valor) ? valor.expression : valor;
  return indice === 0 && dado ? descer(dado, caminho.slice(1)) : null;
}

/** Os valores que chegam a uma folha: ela própria ou, se é um parâmetro, o que dá quem chama. */
function origens(folha, resto = [], via = [], vistos = new Set()) {
  const aqui = [{ no: folha, resto, via }];
  const parametro = parametroDe(folha);
  const nome = parametro && nomeDaFuncao(parametro.funcao);
  if (!nome) return aqui;
  const caminho = [...parametro.caminho, ...resto];
  const chave = `${parametro.funcao.getSourceFile().fileName} ${parametro.funcao.pos} ${parametro.indice} ${caminho.join(".")}`;
  if (vistos.has(chave)) return [];
  vistos.add(chave);
  const { chamadas, aDaOutro, outrosNomes } = usosDe(parametro.funcao, nome);
  const passa = [...via, nome];
  const dadosPor = (chamada) => {
    const dado = argumentoDe(chamada, parametro.indice, caminho);
    if (!dado) return [];
    return dado.resto.length
      ? origens(dado.no, dado.resto, passa, vistos)
      : folhasDeArgumento(dado.no).flatMap((f) => origens(f, [], passa, vistos));
  };
  const dados = chamadas.flatMap(dadosPor);
  if (!aDaOutro && chamadas.length > 0) return dados;
  // Devolvida por um hook ou passada numa prop, as importações não chegam a quem a chama: procura-se
  // pelo nome, e só contam os textos escritos ali, para um nome comum não trazer valores de outros.
  const perto = vizinhos(parametro.funcao.getSourceFile());
  const escritos = chamadasDe(outrosNomes)
    .filter((chamada) => !chamadas.includes(chamada) && perto.has(chamada.getSourceFile()))
    .filter(
      (chamada) =>
        !ts.isIdentifier(chamada.expression) ||
        !temFuncaoPropria(chamada.getSourceFile(), chamada.expression.text),
    )
    .flatMap(dadosPor)
    .filter(({ no }) => ts.isStringLiteralLike(no) || ts.isTemplateExpression(no));
  return [...aqui, ...dados, ...escritos];
}

/** Todos os valores passados como argumento que ninguém traduziu nem marcou. */
export function argumentos() {
  const achados = new Map();
  for (const sf of fontes()) {
    if (relativoDe(sf).startsWith("components/ui/toast")) continue;
    const onde = {
      temMenus: /ContextMenuItem|contextMenu\.show/.test(sf.text),
      temPaleta: /CommandPalette(Action|Submenu|View)?(Item|Group|View)/.test(sf.text),
    };
    const visitar = (no) => {
      for (const [sitio, expressao] of argumentosDe(no, onde)) {
        for (const { no: folha, resto, via } of folhasDeArgumento(expressao).flatMap((f) =>
          origens(f),
        )) {
          // The palette's rows are translated on screen; notices are not.
          if (ts.isJsxElement(folha) && sitio.startsWith("paleta")) continue;
          const origem = folha.getSourceFile();
          const inicio = folha.getStart(origem);
          const achado = {
            inicio,
            fim: folha.getEnd(),
            ficheiro: relativoDe(origem),
            linha: origem.getLineAndCharacterOfPosition(inicio).line + 1,
            elemento: via.length ? `${sitio} via ${via.at(-1)}` : sitio,
            valor: [folha.getText(origem).replace(/\s+/g, " "), ...resto].join("."),
            funcao: ondeFica(folha),
          };
          achados.set(`${achado.ficheiro} ${inicio} ${achado.elemento} ${achado.valor}`, achado);
        }
      }
      ts.forEachChild(no, visitar);
    };
    visitar(sf);
  }
  return [...achados.values()];
}

/** As frases escritas no código que a app pede ao dicionário (`textoDoEcra`); os valores são «{0}». */
export function frasesDoEcra() {
  const frases = new Set();
  const visitar = (no) => {
    if (ts.isCallExpression(no) && /^(textoDoEcra|inPortuguese)$/.test(nomeFinal(no.expression))) {
      for (const { no: folha } of folhasDeArgumento(no.arguments[0]).flatMap((f) => origens(f))) {
        if (ts.isStringLiteralLike(folha)) frases.add(folha.text);
        else if (ts.isTemplateExpression(folha)) {
          frases.add(
            folha.templateSpans.reduce((t, s, i) => `${t}{${i}}${s.literal.text}`, folha.head.text),
          );
        }
      }
    }
    ts.forEachChild(no, visitar);
  };
  fontes().forEach(visitar);
  return [...frases];
}

const linhasDe = (nome) =>
  NodeFS.readFileSync(NodePath.join(raiz, "joca/i18n", nome), "utf8")
    .split(/\r?\n/)
    .filter((linha) => linha !== "" && !linha.startsWith("#"));
export const decididos = () => new Set(linhasDe("textos-da-app.txt"));
export const chaveDe = ({ ficheiro, elemento, valor }) => `${ficheiro} <${elemento}> ${valor}`;
/** Cada linha decide um sítio só: a mesma expressão noutro lugar pede a sua. */
export const chaveDeArgumento = (s) => `${chaveDe(s)} em ${s.funcao}`;

/** Os sítios que ninguém decidiu, e as decisões que já não servem para nada. */
export function porDecidir() {
  const novos = [];
  const velhos = [];
  const marcados = sitios();
  const daApp = decididos();
  const chaves = new Set(marcados.map(chaveDe));
  velhos.push(...[...daApp].filter((chave) => !chaves.has(chave)));
  const falta = (s) => novos.push(`${s.ficheiro}:${s.linha} <${s.elemento}> ${s.valor}`);
  marcados.filter((s) => !daApp.has(chaveDe(s))).forEach(falta);

  const porUsar = new Map();
  for (const linha of linhasDe("argumentos-tal-como-estao.txt")) {
    porUsar.set(linha, (porUsar.get(linha) ?? 0) + 1);
  }
  for (const s of argumentos()) {
    const chave = chaveDeArgumento(s);
    const restam = porUsar.get(chave) ?? 0;
    if (restam > 0) porUsar.set(chave, restam - 1);
    else falta(s);
  }
  for (const [chave, restam] of porUsar) velhos.push(...Array(restam).fill(chave));
  return { novos, velhos };
}

if (
  process.argv[1] &&
  NodePath.resolve(process.argv[1]) === NodeURL.fileURLToPath(import.meta.url)
) {
  const { novos, velhos } = porDecidir();
  for (const novo of novos) console.log(`por decidir: ${novo}`);
  for (const velho of velhos) console.log(`já não existe: ${velho}`);
  process.exit(novos.length + velhos.length === 0 ? 0 : 1);
}
