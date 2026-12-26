// Joca Studio (C10): traduz no DOM a interface do T3, logo a seguir a cada alteração e antes de ela ser
// pintada (o `MutationObserver` corre antes do desenho seguinte): o inglês nunca chega a ver-se.
// Cada nó guarda o original: se o React reescreve o inglês, o texto novo passa a ser o original e
// volta a ser traduzido; o que já está traduzido não se traduz outra vez (sem ciclos).

import type { Tradutor } from "./dicionario";

/**
 * Onde NUNCA se traduz — conteúdo do utilizador ou da IA. Um elemento dentro de qualquer destes
 * (ou com o próprio atributo) fica como está, com os descendentes. Lista única, por ordem de origem:
 */
const SELETORES_EXCLUIDOS = [
  // Contrato com as outras frentes: marcar à mão um bloco que não se traduz.
  // `="atributos"` marca só os atributos do próprio elemento; `="nome"`, o título de um chat ou projeto;
  // `="erro"` não exclui: muda para o tradutor dos erros (`ERRO`).
  '[data-joca-sem-traducao]:not([data-joca-sem-traducao="atributos"]):not([data-joca-sem-traducao="erro"])',
  // Chat: o texto das mensagens do utilizador e da IA é markdown renderizado (ChatMarkdown.tsx: classe
  // `chat-markdown`, também em planos e guias de PR); os botões e o autor à volta continuam traduzidos.
  ".chat-markdown",
  // Chips de contexto, citações e fórmulas: o T3 marca com `data-markdown-copy` o que representa conteúdo.
  "[data-markdown-copy]",
  // Texto pesquisável do chat: títulos e corpo de planos propostos (ProposedPlanCard.tsx).
  '[data-thread-find-text="true"]',
  // Texto escrito por pessoas ou pela IA: o T3 põe-lhe `dir={textDirection(texto)}` (títulos de chats,
  // perguntas do agente e opções delas, nomes de modelos de artefactos). A paleta de comandos e os
  // títulos das secções das Definições também o levam, mas são rótulos: lá traduz-se, e os nomes
  // ficam intactos porque só frases inteiras do dicionário mudam.
  "body [dir]:not([data-command-palette] [dir], [data-joca-settings-title] [dir])",
  // Nomes de projetos (linhas de pasta da barra lateral, caminho do cabeçalho do chat) e títulos de chats
  // pai no caminho — ver também `SELETORES_NOMES`.
  // Os cabeçalhos dos grupos (`shelf:`) não têm nomes: só rótulos.
  '[data-sidebar-row]:not([data-sidebar-row^="shelf:"]) > span:not([aria-hidden]):not(.sr-only)',
  '[data-chat-header] nav ol > li [data-slot="workspace-breadcrumb-text"]',
  // Código, diffs (@pierre/diffs: `diffs-container`) e linhas da pré-visualização de ficheiros.
  "pre",
  "code",
  "diffs-container",
  "[data-line]",
  // Editores e campos: o que lá está escrito é do utilizador (o compositor é um ProseMirror/Tiptap).
  "textarea",
  "[contenteditable]:not([contenteditable='false'])",
  ".ProseMirror",
  ".cm-editor",
  ".monaco-editor",
  // Terminal (ThreadTerminalDrawer.tsx: contentor com o fundo `--terminal-background`).
  '[class*="--terminal-background"]',
  ".xterm",
  // A árvore de ficheiros (@pierre/trees) e a pré-visualização de sites (iframe) vivem fora deste DOM
  // (shadow root / outro documento): o observador nem lá chega.
].join(",");

/** Dentro de uma zona excluída, estas partes voltam a ser interface (botões das caixas de código). */
const SELETORES_REINCLUIDOS = [".chat-markdown-codeblock-header"].join(",");

// Zonas de nomes onde o T3 também escreve rótulos seus: o projeto «solto» chama-se «No project»
// (`SCRATCH_PROJECT_TITLE`, `ChatHeader.tsx`) e um chat sem título fica «New thread» (o título por
// omissão, guardado no chat; barra, cabeçalho, cartões). Só estes textos exatos, a zona inteira, se
// traduzem lá dentro; um chat que alguém chame exatamente «New thread» também passa a «Novo chat».
const SELETORES_NOMES = [
  "[data-sidebar-row] > span",
  '[data-chat-header] nav ol > li [data-slot="workspace-breadcrumb-text"]',
  "body [dir]",
  '[data-joca-sem-traducao="nome"]',
].join(",");
// Sem distinção de maiúsculas: há chats gravados como «New Thread» (vaga 9, D1).
const NOMES_DE_INTERFACE = new Set(["no project", "new thread"]);
// As zonas por fora também têm de ser zonas de nomes: dentro de uma mensagem (`.chat-markdown`) um
// parágrafo que diga «New thread» fica como está.
const rotuloDeInterface = (zona: Element): boolean => {
  if (
    !NOMES_DE_INTERFACE.has(zona.textContent?.trim().toLowerCase() ?? "") ||
    !zona.matches(SELETORES_NOMES)
  ) {
    return false;
  }
  for (let fora = zona.parentElement?.closest(SELETORES_EXCLUIDOS); fora;) {
    if (!fora.matches(SELETORES_NOMES)) return false;
    fora = fora.parentElement?.closest(SELETORES_EXCLUIDOS);
  }
  return true;
};

const SO_ATRIBUTOS = '[data-joca-sem-traducao="atributos"]';
// Um erro pode trazer o que um programa escreveu: só mudam as frases que são da app.
const ERRO = '[data-joca-sem-traducao="erro"]';
const ATRIBUTOS = ["placeholder", "title", "aria-label", "aria-description", "alt"] as const;

// Campos de escrita: o que lá está escrito é do utilizador (zona excluída), mas os atributos do próprio
// campo são interface («Add words, separated by commas» no `placeholder` de uma `textarea`). Para eles
// decide a zona do pai.
const CAMPOS = "input, textarea, [contenteditable]:not([contenteditable='false']), .ProseMirror";

// Logótipo do T3 (`components/T3Wordmark.tsx`, identificado pelo `viewBox`) seguido de «Code»
// (barra lateral, páginas soltas): o desenho «T3» esconde-se e «Code» passa a «JOCA STUDIO».
// Os outros usos do desenho são ícones (linha do tempo do chat) e ficam para o ícone do Joca (adiado).
const WORDMARK_T3 = 'svg[viewBox="15.5309 37 94.3941 56.96"]';
function eWordmarkCode(no: Text, original: string): boolean {
  if (original.trim() !== "Code") return false;
  const logo = no.parentElement?.previousElementSibling;
  if (!logo?.matches(WORDMARK_T3)) return false;
  if ((logo as SVGElement).style.display !== "none") (logo as SVGElement).style.display = "none";
  return true;
}

interface Estado {
  original: string;
  aplicado: string;
}

export interface Camada {
  /** Troca o tradutor (mudança de língua) e volta a passar por toda a página. */
  definirTradutor(tradutor: Tradutor, erros?: Tradutor): void;
  parar(): void;
  /** Medição: duração de cada lote em ms (os últimos 200). */
  readonly lotes: number[];
  /** Os seletores excluídos, para o relatório de cobertura medir o mesmo que a camada vê. */
  readonly excluidos: string;
}

function excluido(el: Element | null): boolean {
  if (!el) return false;
  const zona = el.closest(SELETORES_EXCLUIDOS);
  if (!zona || rotuloDeInterface(zona)) return false;
  const volta = el.closest(SELETORES_REINCLUIDOS);
  return !(volta && zona.contains(volta) && zona !== volta);
}

export function criarCamada(
  raiz: HTMLElement,
  tradutorInicial: Tradutor,
  errosInicial: Tradutor = tradutorInicial,
): Camada {
  let tradutor = tradutorInicial;
  let erros = errosInicial;
  const textos = new WeakMap<Text, Estado>();
  const atributos = new WeakMap<Element, Map<string, Estado>>();
  // Raízes de subárvores novas (percorridas no lote) e nós soltos de mutações (verificados um a um).
  const raizes = new Set<Node>();
  const soltosTexto = new Set<Text>();
  const soltosElemento = new Set<Element>();
  // `closest()` com a lista inteira é o passo caro: resultado guardado por elemento durante um lote.
  const exclusaoNoLote = new Map<Element, boolean>();
  const excluidoNoLote = (el: Element) => {
    let r = exclusaoNoLote.get(el);
    if (r === undefined) exclusaoNoLote.set(el, (r = excluido(el)));
    return r;
  };
  let agendado = 0;
  let titulo: Estado = { original: "", aplicado: "" };
  const lotes: number[] = [];

  // O texto «de origem» de um nó: se ainda mostra o que pusemos, é o original guardado;
  // se o React escreveu outra coisa, essa coisa é o original novo.
  const origemTexto = (no: Text) => {
    const e = textos.get(no);
    return e && no.data === e.aplicado ? e.original : no.data;
  };

  function escreverTexto(no: Text, original: string, final: string) {
    if (final === original) {
      if (textos.has(no) && no.data !== original) no.data = original;
      textos.delete(no);
      return;
    }
    textos.set(no, { original, aplicado: final });
    if (no.data !== final) no.data = final;
  }

  function tratarTexto(no: Text, verificado: boolean) {
    const pai = no.parentElement;
    if (!pai || !no.isConnected || (!verificado && excluidoNoLote(pai))) return;
    const tag = pai.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return;

    const traduzir = pai.closest(ERRO) ? erros : tradutor;

    // Texto seguido (JSX «{n} files changed» dá vários nós irmãos) é uma frase só: traduz-se inteira, no
    // 1.º nó, com os outros vazios, ou fica como está. Aos pedaços, um nome lá dentro passava por frase.
    const nos = [no];
    for (let n = no.previousSibling; n?.nodeType === Node.TEXT_NODE; n = n.previousSibling) {
      nos.unshift(n as Text);
    }
    for (let n = no.nextSibling; n?.nodeType === Node.TEXT_NODE; n = n.nextSibling) {
      nos.push(n as Text);
    }
    const origens = nos.map(origemTexto);
    if (origens.filter((origem) => /\S/.test(origem)).length > 1) {
      const traducao = traduzir(origens.join(""));
      nos.forEach((n, i) =>
        escreverTexto(n, origens[i]!, traducao === null ? origens[i]! : i === 0 ? traducao : ""),
      );
      return;
    }
    const original = origemTexto(no);
    if (eWordmarkCode(no, original)) return escreverTexto(no, original, "JOCA STUDIO");
    escreverTexto(no, original, traduzir(original) ?? original);
  }

  const temAtributos = (el: Element) => ATRIBUTOS.some((nome) => el.hasAttribute(nome));

  const atributosExcluidos = (el: Element) => {
    if (el.matches(SO_ATRIBUTOS)) return true;
    if (!el.matches(CAMPOS)) return excluidoNoLote(el);
    const pai = el.parentElement;
    return pai ? excluidoNoLote(pai) : false;
  };

  function tratarAtributos(el: Element, verificado: boolean) {
    if (!temAtributos(el)) return;
    if (verificado ? el.matches(SO_ATRIBUTOS) : atributosExcluidos(el)) return;
    let mapa = atributos.get(el);
    for (const nome of ATRIBUTOS) {
      const atual = el.getAttribute(nome);
      if (atual === null) continue;
      const e = mapa?.get(nome);
      const original = e && atual === e.aplicado ? e.original : atual;
      const final = tradutor(original) ?? original;
      if (final === original) {
        if (e) {
          mapa!.delete(nome);
          if (atual !== original) el.setAttribute(nome, original);
        }
        continue;
      }
      if (!mapa) atributos.set(el, (mapa = new Map()));
      mapa.set(nome, { original, aplicado: final });
      if (atual !== final) el.setAttribute(nome, final);
    }
  }

  // Fila de trabalho: nós por tratar e se já se sabe que estão fora das zonas excluídas.
  const fila: Array<Text | Element> = [];
  const filaVerificado: boolean[] = [];
  const enfileirar = (no: Text | Element, verificado: boolean) => {
    fila.push(no);
    filaVerificado.push(verificado);
  };

  // Recolhe uma subárvore nova; as zonas excluídas ficam de fora (e, dentro delas, só as partes
  // reincluídas voltam a ser recolhidas).
  function recolher(raiz: Node) {
    if (!raiz.isConnected) return;
    if (raiz.nodeType === Node.TEXT_NODE) return enfileirar(raiz as Text, false);
    if (raiz.nodeType !== Node.ELEMENT_NODE) return;
    const el = raiz as Element;
    if (excluidoNoLote(el)) {
      if (el.matches(CAMPOS)) enfileirar(el, false);
      for (const volta of el.querySelectorAll(SELETORES_REINCLUIDOS)) recolher(volta);
      return;
    }
    enfileirar(el, true);
    const zonas: Element[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        if (n.nodeType !== Node.ELEMENT_NODE || !(n as Element).matches(SELETORES_EXCLUIDOS)) {
          return NodeFilter.FILTER_ACCEPT;
        }
        if (rotuloDeInterface(n as Element)) return NodeFilter.FILTER_ACCEPT;
        if ((n as Element).matches(CAMPOS)) enfileirar(n as Element, false);
        zonas.push(n as Element);
        return NodeFilter.FILTER_REJECT;
      },
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) enfileirar(n as Text | Element, true);
    for (const zona of zonas)
      for (const volta of zona.querySelectorAll(SELETORES_REINCLUIDOS)) recolher(volta);
  }

  // Partir o trabalho por vários frames mostra o que falta em inglês; só acontece numa página enorme,
  // para não a deixar parada.
  const ORCAMENTO_MS = 100;

  function lote() {
    if (agendado) cancelAnimationFrame(agendado);
    agendado = 0;
    registar(observador.takeRecords());
    const inicio = performance.now();
    for (const r of raizes) recolher(r);
    for (const no of soltosTexto) enfileirar(no, false);
    for (const el of soltosElemento) enfileirar(el, false);
    raizes.clear();
    soltosTexto.clear();
    soltosElemento.clear();
    let i = 0;
    while (i < fila.length) {
      const no = fila[i]!;
      if (no.nodeType === Node.TEXT_NODE) tratarTexto(no as Text, filaVerificado[i]!);
      else if (no.isConnected) tratarAtributos(no as Element, filaVerificado[i]!);
      i++;
      if ((i & 63) === 0 && performance.now() - inicio > ORCAMENTO_MS) break;
    }
    fila.splice(0, i);
    filaVerificado.splice(0, i);
    exclusaoNoLote.clear();
    // Título da janela, «projeto / chat - app»: nomes, com o mesmo registo do original que os nós de texto.
    const origemTitulo = document.title === titulo.aplicado ? titulo.original : document.title;
    const finalTitulo = origemTitulo
      .split(/( \/ | - |: )/)
      .map((parte) =>
        NOMES_DE_INTERFACE.has(parte.toLowerCase()) ? (tradutor(parte) ?? parte) : parte,
      )
      .join("");
    titulo = { original: origemTitulo, aplicado: finalTitulo };
    if (document.title !== finalTitulo) document.title = finalTitulo;
    lotes.push(performance.now() - inicio);
    if (lotes.length > 200) lotes.shift();
    // As escritas deste lote não precisam de voltar a passar por aqui.
    observador.takeRecords();
    if (fila.length > 0) agendar();
  }

  const agendar = () => {
    if (!agendado) agendado = requestAnimationFrame(lote);
  };

  const registar = (mutacoes: readonly MutationRecord[]) => {
    for (const m of mutacoes) {
      if (m.type === "characterData") soltosTexto.add(m.target as Text);
      else if (m.type === "attributes") soltosElemento.add(m.target as Element);
      else for (const n of m.addedNodes) raizes.add(n);
    }
  };
  const observador = new MutationObserver((mutacoes) => {
    registar(mutacoes);
    lote();
  });
  observador.observe(raiz, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATRIBUTOS],
  });
  // O título da janela vive fora do <body>.
  const observadorTitulo = new MutationObserver(lote);
  observadorTitulo.observe(document.head, { subtree: true, childList: true, characterData: true });

  raizes.add(raiz);
  lote();

  return {
    lotes,
    excluidos: SELETORES_EXCLUIDOS,
    definirTradutor(novo, novoErros = novo) {
      tradutor = novo;
      erros = novoErros;
      raizes.add(raiz);
      lote();
    },
    parar() {
      observador.disconnect();
      observadorTitulo.disconnect();
      if (agendado) cancelAnimationFrame(agendado);
    },
  };
}
