/**
 * Whether a command ends up paying, through the tasks and scripts it runs and the project files those
 * open. Not seen: installed packages, and what comes from the network or from settings.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The scripts one command runs, read once when it is judged.
import * as NodeFS from "node:fs";

import { type Corrida, lerComando, type OndeCorre, type Pasta } from "../comandos/ler.ts";
import { acimaDe } from "../comandos/pacotes.ts";
import { lugarDe } from "./caminhos.ts";
import {
  CORRE_O_QUE_FAZ,
  DESCODIFICA,
  falaDePagar,
  falaDeServico,
  mexeEmDinheiroNoTerminal,
  temSinalDePagar,
} from "./dinheiro.ts";
import {
  conteudosDe,
  CORREM_FICHEIROS,
  DE_CODIGO_NO_DISCO,
  O_PROPRIO_INTERPRETADOR,
  shellDoGuiao,
  SO_FALA,
  soGrava,
  TAMBEM_CORREM,
} from "./guioes.ts";
import { podeEstar } from "./listagem.ts";
import { gastar } from "./orcamento.ts";
import { corridoLaFora } from "./servidores.ts";
import { lerInteiro, MAX_LETRAS, tarefasDe } from "./tarefas.ts";

/** A task that runs a script that opens a file that runs a task. */
const MAX_FUNDO = 10;
const MAX_FICHEIROS = 200;
const MAX_LIDAS = 4_000_000;
/** Of a file too long to be followed, what is looked at for the name of a service. */
const MAX_LONGO = 3_000_000;
const MAX_FRASE = 2000;

/** What is installed is not the project's, and names the services it works with. */
const INSTALADO = /\/(?:node_modules|site-packages|vendor|\.venv|venv)\//u;
/** One program that runs what it is told by name: `php artisan cobrar:todos`. */
const COM_COMANDOS_SEUS = /(?:^|[\\/])(?:artisan|manage\.py|console|rails|rake)$/iu;
/**
 * What the framework itself brings. These open the whole project to begin, whatever they do, so what
 * its files speak of says nothing. Left out are those that run its jobs or code given to them.
 */
const DO_PROPRIO_FRAMEWORK =
  /^(?:about|check|clear-compiled|collectstatic|completion|createsuperuser|db|down|dumpdata|env|help|inspire|list|loaddata|makemessages|makemigrations|migrate|optimize|pail|routes|runserver|serve|showmigrations|sqlmigrate|test|up|(?:assets|auth|cache|channel|config|db|debug|doctrine|event|filament|ide-helper|key|lang|lint|livewire|make|migrate|model|optimize|package|route|storage|stub|vendor|view):[\w:-]+|queue:(?:clear|failed|flush|forget|monitor|restart|prune-\w+|table)|schedule:(?:clear-cache|interrupt|list))$/u;
const ESCREVEM = /^(?:tee|set-content|out-file|add-content|echo|printf|cat|write-output)$/u;
const COM_REDE = /\b(?:fetch|axios|got|request|requests|httpx|urllib|curl\w*|HttpClient|Http)\b/u;

const nomeDe = (caminho: string) => caminho.replaceAll("\\", "/").replace(/^.*\/(?=.)/u, "");

/** What a language puts at the end of the name of a file it opens. */
const FINS_DE_JS =
  " .js .ts .mjs .cjs .tsx .jsx .mts .cts /index.js /index.ts /index.mjs /index.tsx".split(" ");
const FINS: ReadonlyArray<readonly [RegExp, ReadonlyArray<string>]> = [
  [/\.py$/iu, [".py", "/__init__.py", ""]],
  [/\.rb$/iu, ["", ".rb"]],
  [/\.php$/iu, [""]],
];

const EM_JS =
  /(?:\bfrom|\bimport|\brequire(?:\.resolve)?\s*\(|\bimport\s*\()\s*(["'`])([^"'`\n]+)\1/gu;
const EM_PYTHON =
  /^[ \t]*(?:from[ \t]+([.\w]+)[ \t]+import[ \t]+\(?([\w \t,*]+)|import[ \t]+([\w., \t]+))/gmu;
const EM_RUBY = /\b(?:require_relative|require|load)[ \t(]+(["'])([^"'\n]+)\1/gu;
/** Any text that is the name of a file of code: `fork("x.mjs")`, `new URL("./x.js", …)`, `include 'x.php'`. */
const COMO_FICHEIRO =
  /(["'`])((?:\.{0,2}\/)?[\w@ ./\\-]{1,200}\.(?:[mc]?[jt]sx?|py|rb|php|sh|ps1))\1/gu;

/** The files a piece of code opens by name, each with the folders its name may be from. */
const abertosPor = (
  codigo: string,
  nome: string,
): ReadonlyArray<{ readonly escrito: string; readonly fins: ReadonlyArray<string> }> => {
  const fins = FINS.find(([qual]) => qual.test(nome))?.[1] ?? FINS_DE_JS;
  const abertos = new Map<string, ReadonlyArray<string>>();
  for (const [, , escrito] of codigo.matchAll(COMO_FICHEIRO)) abertos.set(escrito!, [""]);
  if (/\.py$/iu.test(nome)) {
    for (const [, de, nomes, soltos] of codigo.matchAll(EM_PYTHON)) {
      const modulo = (escrito: string) =>
        // `..x` is one folder up, `.x` this one.
        escrito
          .replace(/^\.+/u, (pontos) => "../".repeat(pontos.length - 1))
          .replace(/\.(?=\w)/gu, "/");
      if (de !== undefined) {
        abertos.set(modulo(de), fins);
        for (const um of nomes!.split(",")) {
          const limpo = /\w+/u.exec(um)?.[0];
          if (limpo !== undefined) {
            abertos.set(`${modulo(de)}${/^\.+$/u.test(de) ? "" : "/"}${limpo}`, fins);
          }
        }
      }
      for (const um of (soltos ?? "").split(",")) {
        const limpo = /[.\w]+/u.exec(um)?.[0];
        if (limpo !== undefined) abertos.set(modulo(limpo), fins);
      }
    }
  } else if (/\.rb$/iu.test(nome)) {
    for (const [, , escrito] of codigo.matchAll(EM_RUBY)) abertos.set(escrito!, fins);
  } else {
    for (const [, , escrito] of codigo.matchAll(EM_JS)) {
      // Any other name is of a package.
      if (/^(?:\.{1,2}(?:\/|$)|[@~]\/|\/)/u.test(escrito!)) abertos.set(escrito!, fins);
    }
  }
  return [...abertos].map(([escrito, quais]) => ({ escrito, fins: quais }));
};

const CORRE_TEXTO =
  /(?:\b(?:exec(?:Sync)?|execaCommand(?:Sync)?|system|popen|shell_exec|passthru|proc_open|run|call|check_call|check_output|getoutput)\s*\(\s*[rf]?|\$)(["'`])((?:(?!\1)[^\\]|\\.){1,2000})\1/gu;
const CORRE_LISTA =
  /\b(?:spawn(?:Sync)?|execFile(?:Sync)?|execa(?:Sync)?|Popen|run|call|check_call|check_output)\s*\(\s*(\[?(?:\s*["'`][^"'`\n]*["'`]\s*[,[\]]*){1,40})/gu;

/** The commands a piece of code runs, when they are written in it. */
const comandosEm = (codigo: string): ReadonlyArray<string> => [
  ...[...codigo.matchAll(CORRE_TEXTO)].map(([, , um]) => um!),
  ...[...codigo.matchAll(CORRE_LISTA)].map(([, lista]) =>
    [...lista!.matchAll(/["'`]([^"'`\n]*)["'`]/gu)]
      .map(([, um]) => (/\s/u.test(um!) ? `'${um}'` : um!))
      .join(" "),
  ),
];

const ATRIBUI =
  /(?:^|[\s;&|({])(?:(?:export|set|readonly|local|declare|typeset)\s+)?\$?(?:env:)?([A-Za-z_]\w*)[ \t]*=[ \t]*("[^"]*"|'[^']*'|[^\s;&|)]*)/giu;

/** The command with the values it gives itself, the first of each name and then the last. */
const comValores = (comando: string): ReadonlyArray<string> => {
  if (!/[$%]/u.test(comando)) return [];
  const trocar = (ultimo: boolean): string => {
    let texto = comando;
    for (let volta = 0; volta < 4; volta += 1) {
      const valores = new Map<string, string>();
      for (const [, nome, valor] of texto.matchAll(ATRIBUI)) {
        const qual = nome!.toUpperCase();
        if (ultimo || !valores.has(qual)) {
          valores.set(qual, valor!.replace(/^(["'])([^]*)\1$/u, "$2"));
        }
      }
      const seguinte = texto.replace(
        /\$\{(?:env:)?(\w+)[^}]*\}|\$(?:env:)?(\w+)|%(\w+)%/giu,
        (tudo, um?: string, dois?: string, tres?: string) => {
          const valor = valores.get((um ?? dois ?? tres)!.toUpperCase());
          return valor === undefined || valor.includes(tudo) ? tudo : valor;
        },
      );
      if (seguinte === texto || seguinte.length > MAX_LETRAS) break;
      texto = seguinte;
    }
    return texto;
  };
  return [...new Set([trocar(false), trocar(true)])].filter((um) => um !== comando);
};

export const seguirPagamento = (
  comando: string,
  onde: OndeCorre & { readonly casa: string },
): {
  readonly paga: () => boolean;
  /** For when there is no time left to look: whether what was seen until then speaks of paying. */
  readonly temSinal: () => boolean;
} => {
  const vistos = new Set<string>();
  let ficheiros = 0;
  let letras = 0;
  /** Something was left unread. */
  let cortada = false;
  let sinal = false;
  let temChave = false;
  let falaComFora = false;

  /** Not read whole: only a sign in what is known of it asks. */
  const porLer = (nome: string): boolean => temSinalDePagar(nome);

  const comandoPaga = (texto: string, shell: OndeCorre["shell"], pasta: Pasta, fundo: number) => {
    const chave = `${shell} ${pasta} ${texto}`;
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    if (texto.length > MAX_LETRAS || fundo > MAX_FUNDO) return porLer(texto.slice(0, MAX_LETRAS));
    return (
      umComandoPaga(texto, shell, pasta, fundo) ||
      comValores(texto).some((outro) => umComandoPaga(outro, shell, pasta, fundo))
    );
  };

  const umComandoPaga = (
    texto: string,
    shell: OndeCorre["shell"],
    pasta: Pasta,
    fundo: number,
  ): boolean => {
    const lido = lerComando(texto, { ...onde, shell, pasta });
    if (soGrava(lido.corridas) && !lido.corridas.some(({ ficheiros: de }) => de.length > 0)) {
      return false;
    }
    if (lido.opacos.some(falaDePagar)) return true;
    // Each program alone says nothing of `echo … | base64 -d | sh`.
    if (DESCODIFICA.test(texto) && CORRE_O_QUE_FAZ.test(texto)) return true;
    const daqui = new Set(lido.corridas.flatMap(({ pastas, trabalha }) => trabalha ?? pastas));
    if (lido.opacos.some((um) => codigoPaga(um, "x.js", null, daqui, fundo))) return true;
    if (lido.opacos.some((um) => codigoPaga(um, "x.py", null, daqui, fundo))) return true;
    if (lido.corridas.some(corridaPaga)) return true;

    const correm = lido.corridas.filter(
      ({ programa }) => CORREM_FICHEIROS.test(programa) || TAMBEM_CORREM.test(programa),
    );
    const { corre, de, porVer } = conteudosDe(texto, lido, pasta, onde.casa);
    // `bash "$X/cobrar.sh"`, or one that is not there yet.
    if (
      porVer &&
      correm.some(({ args }) =>
        args.some(({ texto: um }) => !um.startsWith("-") && porLer(nomeDe(um))),
      )
    ) {
      return true;
    }
    if (escritoAgoraPaga(lido.corridas, correm, daqui, fundo)) return true;

    for (const corrida of lido.corridas) {
      const { textos, doProjeto } = corridoLaFora(corrida);
      const ondes = doProjeto ? (corrida.trabalha ?? corrida.pastas) : [null];
      if (textos.some((um) => ondes.some((uma) => comandoPaga(um, "bash", uma, fundo + 1)))) {
        return true;
      }
      const { linhas, codigo, nomes, porVer: semSaber } = tarefasDe(corrida);
      if (semSaber && nomes.some(porLer)) return true;
      if (codigo.some(falaDePagar)) return true;
      for (const linha of linhas) {
        if (falaDePagar(linha.texto)) return true;
        if (comandoPaga(linha.texto, "bash", linha.pasta, fundo + 1)) return true;
      }
    }
    const comandosDele = correm.flatMap(({ args }) => {
      const seu = args.findIndex(({ texto: um }) => COM_COMANDOS_SEUS.test(um));
      return seu === -1 ? [] : [args.slice(seu + 1).find(({ texto: um }) => !um.startsWith("-"))];
    });
    const soDoFramework =
      comandosDele.length > 0 &&
      comandosDele.every((um) => um === undefined || DO_PROPRIO_FRAMEWORK.test(um.texto));
    const guioes = new Map<string, ReadonlySet<Pasta>>(
      corre.flatMap((um) =>
        O_PROPRIO_INTERPRETADOR.test(um) || (soDoFramework && COM_COMANDOS_SEUS.test(um))
          ? []
          : [[um, de.get(um) ?? daqui] as const],
      ),
    );
    for (const { programa, args, pastas, trabalha = pastas, entradas, ficheiros: abre } of correm) {
      const semFicheiro =
        !TAMBEM_CORREM.test(programa) && !args.some(({ texto: um }) => !um.startsWith("-"));
      const nomes = [
        ...(TAMBEM_CORREM.test(programa) ? args : []),
        // `node < x.mjs`, `cat x.mjs | node`.
        ...(semFicheiro ? abre.flatMap(({ escreve, alvo }) => (escreve ? [] : [alvo])) : []),
        ...(semFicheiro && entradas.length === 0
          ? lido.corridas.flatMap((outra) => (outra.programa === "cat" ? outra.args : []))
          : []),
      ];
      for (const { texto: um } of nomes) {
        if (!DE_CODIGO_NO_DISCO.test(um)) continue;
        for (const uma of trabalha) {
          const caminho = lugarDe(uma, um);
          if (caminho !== null) guioes.set(caminho, new Set(trabalha));
        }
      }
    }
    return [...guioes].some(([caminho, pastas]) => ficheiroPaga(caminho, pastas, fundo));
  };

  const corridaPaga = (corrida: Corrida): boolean => {
    const { programa, args } = corrida;
    if (mexeEmDinheiroNoTerminal(corrida)) return true;
    if (
      !SO_FALA.test(programa) &&
      args.some(({ texto: um }) => /[\s(]/u.test(um) && falaDePagar(um))
    ) {
      return true;
    }
    const seu = args.findIndex(({ texto: um }) => COM_COMANDOS_SEUS.test(um));
    return (
      CORREM_FICHEIROS.test(programa) &&
      seu !== -1 &&
      args.slice(seu + 1).some(({ texto: um }) => porLer(um))
    );
  };

  /** What the command itself writes in a file that it then runs. */
  const escritoAgoraPaga = (
    corridas: ReadonlyArray<Corrida>,
    correm: ReadonlyArray<Corrida>,
    daqui: ReadonlySet<Pasta>,
    fundo: number,
  ): boolean => {
    const corridos = new Set([
      ...correm.flatMap(({ args }) => args.map(({ texto: um }) => nomeDe(um))),
      ...corridas.map(({ linha }) => nomeDe(linha.split(/\s/u)[0] ?? "")),
    ]);
    return corridas.some(({ programa, args, entradas, ficheiros: abre }) => {
      const alvo = [
        ...abre.flatMap((um) => (um.escreve ? [um.alvo] : [])),
        ...(/^(?:tee|set-content|out-file|add-content)$/u.test(programa) ? args : []),
      ]
        .map(({ texto: um }) => nomeDe(um))
        .find((um) => corridos.has(um));
      if (alvo === undefined) return false;
      const dentro = [
        ...(ESCREVEM.test(programa) ? [args.map(({ texto: um }) => um).join(" ")] : []),
        ...entradas,
      ].join("\n");
      if (falaDePagar(dentro)) return true;
      const shell = shellDoGuiao(alvo, dentro);
      return shell === null
        ? codigoPaga(dentro, alvo, null, daqui, fundo)
        : [...daqui].some((uma) => comandoPaga(dentro, shell, uma, fundo + 1));
    });
  };

  const codigoPaga = (
    codigo: string,
    nome: string,
    pastaDele: Pasta,
    daqui: ReadonlySet<Pasta>,
    fundo: number,
  ): boolean => {
    if (codigo.length > MAX_LETRAS) return false;
    temChave ||= falaDeServico(codigo);
    falaComFora ||= COM_REDE.test(codigo);
    sinal ||= falaDeServico(codigo);
    const pastas = [...new Set([...(pastaDele === null ? [] : [pastaDele]), ...daqui])];
    const abre = abertosPor(codigo, nome).some(({ escrito, fins }) => {
      const doProjeto = /^[@~]\//u.test(escrito);
      const ondes = doProjeto
        ? pastas.flatMap((uma) => (uma === null ? [] : raizesDoProjeto(uma)))
        : pastas;
      const limpo = doProjeto
        ? escrito.slice(2)
        : /\.php$/iu.test(escrito)
          ? escrito.replace(/^\//u, "")
          : escrito;
      for (const uma of ondes) {
        const base = lugarDe(uma, limpo);
        if (base === null || INSTALADO.test(`${base}/`)) continue;
        const formas = [
          ...fins.map((fim) => `${base}${fim}`),
          // TypeScript writes `./x.js` for `x.ts`.
          ...(/\.[mc]?js$/u.test(base)
            ? [base.replace(/js$/u, "ts"), base.replace(/js$/u, "tsx")]
            : []),
        ];
        const achado = formas.find(existe);
        if (achado !== undefined) return ficheiroPaga(achado, daqui, fundo + 1);
      }
      return false;
    });
    return (
      abre ||
      comandosEm(codigo).some((um) =>
        [...daqui].some((uma) => comandoPaga(um.slice(0, MAX_FRASE), "bash", uma, fundo + 1)),
      )
    );
  };

  const ficheiroPaga = (caminho: string, daqui: ReadonlySet<Pasta>, fundo: number): boolean => {
    const chave = `${caminho}\n${[...daqui].join("\n")}`;
    if (vistos.has(chave) || INSTALADO.test(caminho)) return false;
    vistos.add(chave);
    sinal ||= temSinalDePagar(nomeDe(caminho));
    if (ficheiros >= MAX_FICHEIROS || letras >= MAX_LIDAS || fundo > MAX_FUNDO) {
      cortada = true;
      return porLer(nomeDe(caminho));
    }
    ficheiros += 1;
    const dentro = lerInteiro(caminho);
    if (dentro === undefined) return false;
    if (dentro === null) {
      return (
        porLer(nomeDe(caminho)) ||
        (DE_CODIGO_NO_DISCO.test(caminho) && falaDeServico(inicioDe(caminho)))
      );
    }
    letras += dentro.length;
    if (falaDePagar(dentro)) return true;
    const shell = /\.(?:cmd|bat)$/iu.test(caminho) ? "cmd" : shellDoGuiao(caminho, dentro);
    if (shell !== null) {
      return [...daqui].some((uma) => comandoPaga(dentro, shell, uma, fundo + 1));
    }
    return codigoPaga(dentro, nomeDe(caminho), caminho.replace(/\/[^/]*$/u, ""), daqui, fundo);
  };

  return {
    paga: () =>
      comandoPaga(comando, onde.shell, onde.pasta, 0) ||
      // The key of a service in one file, and what talks to others in another.
      (temChave && falaComFora) ||
      (cortada && sinal),
    temSinal: () => sinal || temSinalDePagar(comando),
  };
};

const existe = (caminho: string): boolean => {
  if (!podeEstar(caminho)) return false;
  gastar();
  return NodeFS.statSync(caminho, { throwIfNoEntry: false })?.isFile() === true;
};

/** Where `@/x` and `~/x` are, in the projects that write it. */
const raizesDoProjeto = (pasta: string): ReadonlyArray<string> => {
  const raiz = acimaDe(pasta).find((uma) => existe(`${uma}/package.json`));
  return raiz === undefined ? [] : [`${raiz}/src`, raiz];
};

const inicioDe = (caminho: string): string => {
  gastar(MAX_LONGO / 50_000);
  let ficheiro: number | undefined;
  try {
    ficheiro = NodeFS.openSync(caminho, "r");
    const lido = Buffer.alloc(MAX_LONGO);
    return lido.toString("latin1", 0, NodeFS.readSync(ficheiro, lido));
  } catch {
    return "";
  } finally {
    if (ficheiro !== undefined) NodeFS.closeSync(ficheiro);
  }
};
