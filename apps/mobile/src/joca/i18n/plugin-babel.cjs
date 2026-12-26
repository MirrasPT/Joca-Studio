// Joca Studio (M-C10): plugin Babel da língua. Cada literal de interface do T3 (texto JSX, atributos e chaves
// de texto, `Dialog.alert`) passa por `./texto.ts`. Um valor só passa quando a expressão diz que é um erro ou um
// aviso (`error.message`), ou quando o sítio o diz com `jocaDaApp(…)`: títulos, nomes, ficheiros, mensagens e
// saídas de programas nunca passam, mesmo iguais a uma frase da app. Opção `recolher` (extrator): junta as frases num Set em vez de transformar.
const path = require("node:path");

const RAIZ_SRC = path.resolve(__dirname, "../..");
const RUNTIME = path.join(__dirname, "texto");
// Código partilhado com o web que o telemóvel mostra (diagnóstico da ligação, avisos): só troca de marca.
const PACOTES_SO_MARCA = ["client-runtime", "shared"].map(
  (nome) => path.resolve(RAIZ_SRC, "../../../packages", nome, "src") + path.sep,
);
const MARCA = /\bT3 Code\b|\bT3\b(?! Connect\b| Chat\b)/g;
const { jocaTextoDaMarca } = require("../../../../../packages/client-runtime/src/joca/marca.ts");
const {
  currentSettingsTrail,
} = require("../../../../../packages/client-runtime/src/joca/textos/indicacoes.ts");
const paraChat = (texto) => currentSettingsTrail(jocaTextoDaMarca(texto));
const EXCLUIDOS = [
  __dirname + path.sep,
  // JOCA: LICENCAS — atribuição legal do T3 Code (licença MIT): «T3 Code» tem de ficar como está.
  path.join(RAIZ_SRC, "joca", "licenca.ts"),
  path.join(RAIZ_SRC, "features", "showcase") + path.sep,
  path.join(RAIZ_SRC, "features", "development") + path.sep,
];

const NOME_DE_TEXTO =
  /^(label|title|subtitle|detail|description|placeholder|message|hint|footer|caption|eyebrow|aside|error|summary|reason|notice|headerTitle|row)$|[a-z](Label|Title|Placeholder|Hint|Message|Description|Reason|Text)$/;
// Chamadas cujos argumentos são texto de interface (avisos, erros mostrados, rótulos de progresso). Nomes
// genéricos (`fail`, `run`, `confirm`…) só sem objeto: são as funções locais do T3 que mostram a mensagem.
const CHAMADAS = new Set([
  "Dialog.alert",
  "Alert.alert",
  "Alert.prompt",
  "settingsPage",
  "action.confirm",
  "Error",
  "AggregateError",
  "alertFailure",
  "alertOnFailure",
  "checkThreadOperationPermission",
  "cloudDpopError",
  "compactWorkEntryText",
  "confirm",
  "createNoticeRow",
  "errorMessage",
  "fail",
  "failure",
  "field",
  "finish",
  "managedSubtitle",
  "report",
  "reportUpdateFailure",
  "respond",
  "restoreQueuedMessage",
  "run",
  "runCloneAction",
  "runSelectedThreadGitMutation",
  "sectionAction",
  "setError",
  "setLoadError",
  "setNotice",
  "setStatus",
  "setThreadComposerError",
  "unavailable",
  "wrapError",
]);
const CHAMADAS_QUE_MOSTRAM =
  /^(Dialog\.alert|Alert\.(alert|prompt)|set[A-Z]\w*(Error|Notice|Status)|alert\w*)$/;
// Variáveis e funções cujo nome diz que guardam/devolvem texto (`statusLabel`, `EMPTY_MESSAGE`,
// `formatNextRun`), e tabelas de rótulos (`PAGE_TITLES = { threads: "Threads" }`). UPPER_SNAKE vê-se em camelCase.
const NOME_COM_TEXTO =
  /^(label|title|subtitle|summary|text|message|reason|notice|detail|description|placeholder|hint|caption|footer|error|status|verb|emptyText)$|[a-z](Label|Title|Subtitle|Summary|Text|Message|Reason|Notice|Detail|Description|Placeholder|Hint|Caption|Footer|Error|Status|Action|Explanation)$/;
const FUNCAO_DE_TEXTO = /^(format|describe)[A-Z]/;
const TABELA_DE_TEXTO =
  /^(copy|labels|titles|messages)$|[a-z](Labels?|Titles?|Subtitles?|Text|Copy|Messages|Note|Names)$/;
const camelo = (nome) =>
  /^[A-Z0-9_]+$/.test(nome)
    ? nome.toLowerCase().replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())
    : nome;
const TEM_LETRAS = /[A-Za-z]{2}/;
// O nome do que a app escreve quando algo corre mal, no fim de uma expressão: `props.error`, `disabledReason`,
// `errorDisplayMessage(…)`. `message` só de um erro (`cause.message`): o resto pode ser de uma pessoa.
const NOME_DE_ERRO =
  /^(error|erro|problem|problema|motivo|falha|notice|warning|failure|reason)$|(Error|Failure|Problem|Reason|Notice|Warning|Denial)$|([eE]rror|[fF]ailure)[A-Z]?\w*(Message|Text|Title)$|^(errorDisplayMessage|errorMessage|textoDoErro)$/;
const DONO_DE_MENSAGEM = /^(cause|e|err|lido|resultado|result|reading)$|[eE]rror?$|[fF]ailure$/;

/** A expressão diz pelo nome que traz um erro ou um aviso da app? */
function ehErroDaApp(t, no) {
  if (t.isTSNonNullExpression(no)) return ehErroDaApp(t, no.expression);
  if (t.isIdentifier(no)) return NOME_DE_ERRO.test(no.name);
  if (t.isCallExpression(no) || t.isOptionalCallExpression(no)) return ehErroDaApp(t, no.callee);
  if (!t.isMemberExpression(no) && !t.isOptionalMemberExpression(no)) return false;
  if (no.computed || !t.isIdentifier(no.property)) return false;
  if (NOME_DE_ERRO.test(no.property.name)) return true;
  if (no.property.name !== "message") return false;
  const dono = t.isIdentifier(no.object) ? no.object.name : no.object.property?.name;
  return DONO_DE_MENSAGEM.test(dono ?? "");
}

// O GT diz em inglês o que não tem tradução: `useMessages`/`getMessages` passam pelas de `./texto.ts`, que
// traduzem a frase da app. Os valores já lá dentro ficam como estão.
const MENSAGENS_DO_GT = new Map([
  ["useMessages", "useJocaMessages"],
  ["getMessages", "getJocaMessages"],
]);
// Fora de uma frase (valor de `reason`, `label`, …) só conta como texto de interface o que o parece:
// palavra seguida de mais texto («Upload failed») ou palavra com maiúscula («Settings»). Assim ficam de fora
// valores de enumeração e chaves que o T3 guarda nos mesmos nomes (`reason: "user"`, `largeTitle: "text-2xl"`).
// A marca «T3»/«T3 Code» conta sempre como texto, para chegar à troca de marca de `./texto.ts`.
const PARECE_FRASE = /[A-Za-z]{2,}[.,:;!?…'’]?\s+\S|^\s*[A-Z][a-z]|\bT3\b/;

function nomeDaChamada(t, callee) {
  if (t.isIdentifier(callee)) return callee.name;
  if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object)) {
    return `${callee.object.name}.${callee.property.name}`;
  }
  return null;
}

function nomeDaChave(t, prop) {
  if (prop.computed) return null;
  if (t.isIdentifier(prop.key)) return prop.key.name;
  if (t.isStringLiteral(prop.key)) return prop.key.value;
  return null;
}

// GT translates the children of these by position. What goes inside their values is ours again.
const FRASES_DO_GT = new Set(["T", "Branch", "Plural"]);
const VALORES_DO_GT = new Set(["Var", "Num", "DateTime", "Currency", "RelativeTime"]);

/** O elemento é (parte de) uma mensagem que o GT traduz? */
function dentroDeFraseDoGt(t, caminho) {
  for (let p = caminho; p; p = p.parentPath) {
    if (!p.isJSXElement()) continue;
    const nome = p.node.openingElement.name;
    if (!t.isJSXIdentifier(nome)) continue;
    if (VALORES_DO_GT.has(nome.name)) return false;
    if (FRASES_DO_GT.has(nome.name)) return true;
  }
  return false;
}

/** Nome da variável/função/método onde vive uma função (`const title = useMemo(() => …)` → `title`). */
function nomeDaFuncao(t, funcao) {
  if (!funcao) return null;
  if (funcao.node.id) return funcao.node.id.name;
  if ((funcao.isObjectMethod() || funcao.isClassMethod()) && t.isIdentifier(funcao.node.key)) {
    return funcao.node.key.name;
  }
  let pai = funcao.parentPath;
  if (pai.isCallExpression()) pai = pai.parentPath;
  if (pai.isVariableDeclarator() && t.isIdentifier(pai.node.id)) return pai.node.id.name;
  if ((pai.isObjectProperty() || pai.isClassProperty()) && t.isIdentifier(pai.node.key)) {
    return pai.node.key.name;
  }
  return null;
}

/**
 * O código compara este nome (variável, ou o resultado da função) com um literal (`x === "Detached HEAD"`,
 * `switch (x)`)? Então o valor é também uma chave e não se traduz.
 */
function comparadoComLiteral(t, caminho, nome) {
  const ligacao = caminho.scope.getBinding(nome);
  if (!ligacao) return false;
  return ligacao.referencePaths.some((ref) => {
    let uso = ref;
    if (uso.parentPath.isCallExpression() && uso.parent.callee === uso.node) uso = uso.parentPath;
    const pai = uso.parentPath;
    if (pai.isSwitchStatement()) return true;
    if (!pai.isBinaryExpression() || !/^[!=]==?$/.test(pai.node.operator)) return false;
    const outro = pai.node.left === uso.node ? pai.node.right : pai.node.left;
    return t.isStringLiteral(outro) || t.isTemplateLiteral(outro);
  });
}

/** A propriedade está numa tabela de rótulos (`const KIND_LABELS = { … }`, também aninhada)? */
function dentroDeTabela(t, caminho) {
  let p = caminho.parentPath;
  while (
    p &&
    (p.isObjectExpression() ||
      p.isObjectProperty() ||
      p.isTSAsExpression() ||
      p.isTSSatisfiesExpression())
  ) {
    p = p.parentPath;
  }
  return Boolean(
    p?.isVariableDeclarator() &&
    t.isIdentifier(p.node.id) &&
    TABELA_DE_TEXTO.test(camelo(p.node.id.name)),
  );
}

module.exports = function jocaLingua({ types: t }) {
  const feitos = new WeakSet();

  function chamar(state, funcao, args) {
    state.jocaUsadas.add(funcao);
    const no = t.callExpression(t.identifier(`_joca_${funcao}`), args);
    feitos.add(no);
    return no;
  }

  /** Padrão «Delete {0}?» e os valores, a partir de partes (strings) e expressões intercaladas. */
  function padraoDe(quasis, expressoes) {
    let padrao = "";
    quasis.forEach((q, i) => {
      padrao += q.replace(/[{}]/g, (c) => (c === "{" ? "{{" : "}}"));
      if (i < expressoes.length) padrao += `{${i}}`;
    });
    return padrao;
  }

  /**
   * Traduz uma expressão em posição de texto. Devolve o nó novo, ou `null` se não há nada a fazer.
   * `dentro`: valor dentro de uma frase (`${n === 1 ? "file" : "files"}`), onde uma palavra solta é texto.
   */
  function traduzirExpressao(no, state, dentro = false) {
    if (!no || feitos.has(no)) return null;
    const ehTexto = (s) => (dentro ? TEM_LETRAS : PARECE_FRASE).test(s);
    if (t.isStringLiteral(no)) {
      if (!ehTexto(no.value)) return null;
      if (state.recolher) return (void state.recolher.add(no.value), null);
      return chamar(state, "t", [t.stringLiteral(no.value)]);
    }
    if (t.isTemplateLiteral(no)) {
      const quasis = no.quasis.map((q) => q.value.cooked ?? q.value.raw);
      // Com valores, basta haver palavras à volta deles (`${label} theme`, `${n} files`).
      const texto = quasis.join(no.expressions.length ? " {0} " : "");
      if (!(no.expressions.length ? TEM_LETRAS.test(texto) : ehTexto(texto))) return null;
      // Os valores podem ser eles próprios texto do código (`${busy ? "Saving" : "Save"}`).
      const expressoes = no.expressions.map((e) => traduzirOuEnvolver(e, state, true) ?? e);
      if (no.expressions.length === 0) {
        if (state.recolher) return (void state.recolher.add(quasis[0]), null);
        return chamar(state, "t", [t.stringLiteral(quasis[0])]);
      }
      const padrao = padraoDe(quasis, expressoes);
      if (state.recolher) return (void state.recolher.add(padrao), null);
      return chamar(state, "p", [t.stringLiteral(padrao), t.arrayExpression(expressoes)]);
    }
    if (t.isConditionalExpression(no)) {
      const sim = traduzirOuEnvolver(no.consequent, state, dentro);
      const nao = traduzirOuEnvolver(no.alternate, state, dentro);
      if (!sim && !nao) return null;
      return t.conditionalExpression(no.test, sim ?? no.consequent, nao ?? no.alternate);
    }
    if (t.isLogicalExpression(no)) {
      const direita = traduzirExpressao(no.right, state, dentro);
      // `erro ?? "…"`: o valor da esquerda também pode ser uma frase do servidor.
      const esquerda = no.operator === "&&" ? null : envolver(no.left, state);
      if (!direita && !esquerda) return null;
      return t.logicalExpression(no.operator, esquerda ?? no.left, direita ?? no.right);
    }
    if (
      t.isTSAsExpression(no) ||
      t.isTSSatisfiesExpression(no) ||
      t.isParenthesizedExpression(no)
    ) {
      return traduzirExpressao(no.expression, state, dentro);
    }
    return null;
  }

  /**
   * Um erro ou aviso em posição de texto (`{error.message}`) pode ser uma frase do servidor: envolve-se em
   * `d(…)`, que só troca frases inteiras conhecidas (`./texto.ts`).
   */
  function envolver(no, state) {
    if (!no || feitos.has(no) || state.recolher || !ehErroDaApp(t, no)) return null;
    return chamar(state, "d", [no]);
  }
  const traduzirOuEnvolver = (no, state, dentro) =>
    traduzirExpressao(no, state, dentro) ?? envolver(no, state);

  const visitante = {
    ImportDeclaration(caminho, state) {
      if (state.recolher || caminho.node.source.value !== "gt-react-native") return;
      const nossas = caminho.node.specifiers.filter(
        (s) => t.isImportSpecifier(s) && MENSAGENS_DO_GT.has(s.imported.name),
      );
      if (nossas.length === 0) return;
      state.jocaMensagens.push(
        ...nossas.map((s) =>
          t.importSpecifier(s.local, t.identifier(MENSAGENS_DO_GT.get(s.imported.name))),
        ),
      );
      caminho.node.specifiers = caminho.node.specifiers.filter((s) => !nossas.includes(s));
      if (caminho.node.specifiers.length === 0) caminho.remove();
    },
    JSXElement(caminho, state) {
      filhosDe(caminho, state);
    },
    JSXFragment(caminho, state) {
      filhosDe(caminho, state);
    },
    JSXAttribute(caminho, state) {
      const nome = caminho.node.name;
      if (!t.isJSXIdentifier(nome) || !NOME_DE_TEXTO.test(nome.name)) return;
      const valor = caminho.node.value;
      const expressao = t.isJSXExpressionContainer(valor) ? valor.expression : valor;
      const novo = traduzirOuEnvolver(expressao, state);
      if (novo) caminho.node.value = t.jsxExpressionContainer(novo);
    },
    ObjectProperty(caminho, state) {
      const chave = nomeDaChave(t, caminho.node);
      if (!chave) return;
      if (chave === "text") {
        // Botões de diálogo (`{ text: "Cancel", style: "cancel" }`); fora disso, `text` é muitas vezes conteúdo.
        const irmaos = caminho.parent.properties ?? [];
        const ehBotao = irmaos.some((p) => {
          const k = t.isObjectProperty(p) || t.isObjectMethod(p) ? nomeDaChave(t, p) : null;
          return k === "style" || k === "onPress";
        });
        if (!ehBotao) return;
      } else if (!NOME_DE_TEXTO.test(chave) && !dentroDeTabela(t, caminho)) return;
      const novo = traduzirExpressao(caminho.node.value, state);
      if (novo) caminho.node.value = novo;
    },
    "CallExpression|NewExpression"(caminho, state) {
      const nome = nomeDaChamada(t, caminho.node.callee);
      if (nome === "jocaDaApp" && !state.recolher && !feitos.has(caminho.node)) {
        caminho.replaceWith(chamar(state, "d", caminho.node.arguments));
        return;
      }
      if (!nome || !CHAMADAS.has(nome)) return;
      // Valores dinâmicos só nas chamadas que mostram (avisos, estados de erro); as outras podem enviar dados.
      const mostra = CHAMADAS_QUE_MOSTRAM.test(nome);
      caminho.node.arguments = caminho.node.arguments.map(
        (a) => (mostra ? traduzirOuEnvolver(a, state) : traduzirExpressao(a, state)) ?? a,
      );
    },
    VariableDeclarator(caminho, state) {
      const id = caminho.node.id;
      if (!t.isIdentifier(id) || !NOME_COM_TEXTO.test(camelo(id.name))) return;
      if (comparadoComLiteral(t, caminho, id.name)) return;
      const novo = traduzirExpressao(caminho.node.init, state);
      if (novo) caminho.node.init = novo;
    },
    ReturnStatement(caminho, state) {
      if (!devolveTexto(caminho.getFunctionParent())) return;
      const novo = traduzirExpressao(caminho.node.argument, state);
      if (novo) caminho.node.argument = novo;
    },
    ArrowFunctionExpression(caminho, state) {
      if (t.isBlockStatement(caminho.node.body) || !devolveTexto(caminho)) return;
      const novo = traduzirExpressao(caminho.node.body, state);
      if (novo) caminho.node.body = novo;
    },
  };

  function devolveTexto(funcao) {
    const nome = nomeDaFuncao(t, funcao);
    if (!nome || !(NOME_COM_TEXTO.test(camelo(nome)) || FUNCAO_DE_TEXTO.test(nome))) return false;
    return !comparadoComLiteral(t, funcao.parentPath, nome);
  }

  /** Filhos de um elemento: texto sozinho → `t("…")`; texto com valores → padrão `n("Delete {0}?", [name])`. */
  function filhosDe(caminho, state) {
    const no = caminho.node;
    if (feitos.has(no)) return;
    feitos.add(no);
    const filhos = t.react.buildChildren(no);
    if (!filhos.some((f) => t.isStringLiteral(f) && TEM_LETRAS.test(f.value))) {
      // Sem texto direto: cada filho-expressão é uma posição de texto (`{erro ?? "…"}`, `{a ? "X" : "Y"}`).
      for (const filho of no.children) {
        if (!t.isJSXExpressionContainer(filho)) continue;
        const novo = traduzirOuEnvolver(filho.expression, state);
        if (novo) filho.expression = novo;
      }
      return;
    }
    if (filhos.some((f) => t.isJSXSpreadChild(f))) return;
    if (filhos.length === 1) {
      // Texto JSX vê-se sempre: uma palavra solta («in ») também é texto.
      const novo = traduzirExpressao(filhos[0], state, t.isStringLiteral(filhos[0]));
      if (novo) no.children = [t.jsxExpressionContainer(novo)];
      return;
    }
    const quasis = [""];
    const valores = [];
    for (const f of filhos) {
      if (t.isStringLiteral(f)) quasis[quasis.length - 1] += f.value;
      else {
        valores.push(traduzirOuEnvolver(f, state, true) ?? f);
        quasis.push("");
      }
    }
    // Só texto (`in{" "}`): vê-se sempre, basta ter letras; com valores, tem de parecer frase.
    if (!(valores.length ? PARECE_FRASE : TEM_LETRAS).test(quasis.join(" {0} "))) return;
    if (valores.length === 0) {
      if (state.recolher) return void state.recolher.add(quasis[0]);
      no.children = [t.jsxExpressionContainer(chamar(state, "t", [t.stringLiteral(quasis[0])]))];
      return;
    }
    // Merged into one string, a GT message loses its values in every language but English.
    if (dentroDeFraseDoGt(t, caminho)) return;
    const padrao = padraoDe(quasis, valores);
    if (state.recolher) return void state.recolher.add(padrao);
    no.children = [
      t.jsxExpressionContainer(
        chamar(state, "n", [t.stringLiteral(padrao), t.arrayExpression(valores)]),
      ),
    ];
  }

  // Literais com a marca que não passam por `./texto.ts` (fora das heurísticas, ou no código partilhado):
  // a troca faz-se já aqui. Os que passam ficam em inglês, que são a chave do dicionário.
  const visitanteMarca = {
    "StringLiteral|TemplateElement|JSXText"(caminho) {
      const no = caminho.node;
      const valor = caminho.isTemplateElement() ? no.value.cooked : no.value;
      if (!valor || !/\bT3\b/.test(valor)) return;
      const pai = caminho.parentPath;
      if (pai.isImportDeclaration() || pai.isExportDeclaration() || pai.isTSLiteralType()) return;
      if (pai.isObjectProperty() && pai.node.key === no) return;
      if (
        pai.isCallExpression() &&
        /^_joca_/.test(pai.node.callee.name ?? "") &&
        pai.node.arguments[0] === no
      ) {
        return;
      }
      if (caminho.isTemplateElement()) {
        no.value = {
          raw: no.value.raw.replace(MARCA, "Joca Studio"),
          cooked: valor.replace(MARCA, "Joca Studio"),
        };
      } else {
        no.value = valor.replace(MARCA, "Joca Studio");
      }
    },
  };

  // «thread» passa a «chat» nas mensagens do GT, e só nelas: fora delas é código. A chave já foi
  // calculada sobre o original (`precomputeMessages`), por isso a tradução continua a casar.
  const trocarNaArvore = (caminho) => {
    const pai = caminho.parentPath;
    if (pai.isObjectProperty() && pai.node.key === caminho.node) return;
    if (pai.isArrayExpression()) {
      // `["threads"]` é o nome de um valor, `["threads", "plural", {…}]` a cabeça de um plural.
      const elementos = pai.node.elements;
      if (elementos.length === 1) return;
      const ramo = elementos.length === 3 && t.isObjectExpression(elementos[2]);
      if (ramo && caminho.key < 2) return;
    }
    caminho.node.value = paraChat(caminho.node.value);
  };
  const visitanteChat = {
    // `msg` com valores, já em chamada: `_taggedTemplateLiteral(["Delete ", " threads"])`.
    CallExpression(caminho) {
      if (!t.isIdentifier(caminho.node.callee, { name: "_taggedTemplateLiteral" })) return;
      for (const parte of caminho.node.arguments[0]?.elements ?? []) {
        if (t.isStringLiteral(parte)) parte.value = paraChat(parte.value);
      }
    },
    ObjectProperty(caminho) {
      if (nomeDaChave(t, caminho.node) !== "$_tree") return;
      const valor = caminho.get("value");
      if (valor.isStringLiteral()) valor.node.value = paraChat(valor.node.value);
      else valor.traverse({ StringLiteral: trocarNaArvore });
    },
    "StringLiteral|JSXText"(caminho) {
      const pai = caminho.parentPath;
      if (pai.isCallExpression() && /^_joca_/.test(pai.node.callee.name ?? "")) return;
      if (dentroDeFraseDoGt(t, caminho)) caminho.node.value = paraChat(caminho.node.value);
    },
  };

  return {
    name: "joca-lingua",
    visitor: {
      Program: {
        enter(programa, state) {
          const ficheiro = state.filename ?? "";
          if (
            !state.opts.recolher &&
            /\.tsx?$/.test(ficheiro) &&
            !/\.test\.tsx?$/.test(ficheiro) &&
            PACOTES_SO_MARCA.some((pasta) => ficheiro.startsWith(pasta))
          ) {
            programa.traverse(visitanteMarca);
            programa.traverse(visitanteChat);
            return;
          }
          state.jocaAtivo =
            ficheiro.startsWith(RAIZ_SRC + path.sep) &&
            /\.tsx?$/.test(ficheiro) &&
            // `.browser.ts` corre dentro de uma WebView (embutido pelo Metro como script), sem a app.
            !/\.(test\.tsx?|browser\.ts)$/.test(ficheiro) &&
            !EXCLUIDOS.some((pasta) => ficheiro.startsWith(pasta));
          state.recolher = state.opts.recolher ?? null;
          state.jocaUsadas = new Set();
          state.jocaMensagens = [];
          if (!state.jocaAtivo) return;
          // Percurso próprio, antes dos plugins do preset (React Compiler, JSX): vê o código como foi escrito.
          programa.traverse(visitante, state);
          if (state.recolher) return;
          programa.traverse(visitanteMarca);
          programa.traverse(visitanteChat);
          if (state.jocaUsadas.size + state.jocaMensagens.length === 0) return;
          let relativo = path.relative(path.dirname(ficheiro), RUNTIME).split(path.sep).join("/");
          if (!relativo.startsWith(".")) relativo = `./${relativo}`;
          programa.unshiftContainer(
            "body",
            t.importDeclaration(
              [
                ...[...state.jocaUsadas].map((f) =>
                  t.importSpecifier(t.identifier(`_joca_${f}`), t.identifier(`jocaTexto_${f}`)),
                ),
                ...state.jocaMensagens,
              ],
              t.stringLiteral(relativo),
            ),
          );
        },
      },
    },
  };
};
