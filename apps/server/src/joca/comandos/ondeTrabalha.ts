/** The folder a program is told to work in by its own options, which is not where it is started. Pure. */
import type { Palavra } from "./palavras.ts";

export interface Trabalho {
  /** Folders it goes to, each from the one before. */
  readonly vai: ReadonlyArray<Palavra>;
  /** Packages of the project, as they are written; `*` is all of them. */
  readonly pacotes: ReadonlyArray<string>;
  /** The folder all packages are in. */
  readonly naRaiz: boolean;
  /** Written after the name of a script it may be for that script, which then runs right here. */
  readonly talvezAqui: boolean;
}

const PELO_C = /^(?:-C|--(?:directory|chdir))(?:=(.*))?$|^-C(.+)$/u;
const PELO_NPM = /^(?:-C|--?prefix?)(?:=(.*))?$/u;
const PELO_CWD = /^--cwd(?:=(.*))?$/u;
const PASTA: ReadonlyMap<string, RegExp> = new Map([
  ["npm", PELO_NPM],
  ["npx", PELO_NPM],
  ["pnpm", /^(?:-C|--(?:dir|prefix))(?:=(.*))?$/u],
  ["pnpx", /^(?:-C|--(?:dir|prefix))(?:=(.*))?$/u],
  ["yarn", PELO_CWD],
  ["bun", PELO_CWD],
  ["bunx", PELO_CWD],
  ["composer", /^(?:-d|--working-dir)(?:=(.*))?$|^-d(.+)$/u],
  ["make", PELO_C],
  ["gmake", PELO_C],
  ["just", /^(?:-d|--working-directory)(?:=(.*))?$/u],
  ["git", /^-C$/u],
  ["env", PELO_C],
  ["sudo", /^(?:-D|--chdir)(?:=(.*))?$|^-D(.+)$/u],
  ["cargo", PELO_C],
  ["go", /^-C(?:=(.*))?$/u],
  ["uv", /^--(?:directory|project)(?:=(.*))?$/u],
  ["poetry", /^(?:-[CP]|--(?:directory|project))(?:=(.*))?$/u],
  ["start-process", /^-wo\w*$/iu],
  ["saps", /^-wo\w*$/iu],
  ["pwsh", /^-(?:wd|wo\w*)$/iu],
  ["powershell", /^-(?:wd|wo\w*)$/iu],
]);
const PACOTE: ReadonlyMap<string, RegExp> = new Map([
  ["npm", /^(?:-w|--?workspace)(?:=(.*))?$/u],
  ["npx", /^(?:-w|--?workspace)(?:=(.*))?$/u],
  ["pnpm", /^(?:-F|--filter(?:-prod)?)(?:=(.*))?$|^-F(.+)$/u],
  ["bun", /^(?:-F|--filter)(?:=(.*))?$|^-F(.+)$/u],
]);
const TODOS: ReadonlyMap<string, RegExp> = new Map([
  ["npm", /^(?:-ws|--?workspaces)(?:=true)?$/u],
  ["npx", /^(?:-ws|--?workspaces)(?:=true)?$/u],
  ["pnpm", /^(?:-r|--recursive)$/u],
  ["bun", /^--workspaces$/u],
]);
const CORRE = /^(?:run|run-script|exec|x|dlx)$/u;
/** Their options end where the command, or what they run, begins. */
const SO_ANTES = /^(?:git|env|sudo)$/u;
const COM_VALOR =
  /^(?:-c|-u|-g|--(?:git-dir|work-tree|namespace|unset|user|group|registry|tag|loglevel|userconfig|reporter))$/u;
const VAZIA: Palavra = { texto: "", dinamica: true, parte: false };

export const ondeTrabalha = (programa: string, args: ReadonlyArray<Palavra>): Trabalho => {
  const pasta = PASTA.get(programa);
  const pacote = PACOTE.get(programa);
  const vai: Array<Palavra> = [];
  const pacotes: Array<string> = [];
  const soltas: Array<string> = [];
  let naRaiz = false;
  let talvezAqui = false;
  /** The name of the script was already said. */
  const jaDisse = () =>
    /^(?:pnpm|yarn|bun)$/u.test(programa) && soltas.length > (CORRE.test(soltas[0] ?? "") ? 1 : 0);
  for (let indice = 0; indice < args.length; indice += 1) {
    const palavra = args[indice]!;
    const { texto } = palavra;
    if (texto === "--") break;
    if (!texto.startsWith("-")) {
      if (SO_ANTES.test(programa)) break;
      if (soltas.length === 0 && programa === "yarn" && texto === "workspace") {
        indice += 1;
        pacotes.push(args[indice]?.texto ?? "*");
      } else if (
        soltas.length === 0 &&
        ((programa === "yarn" && texto === "workspaces") ||
          (programa === "pnpm" && /^(?:recursive|multi|m)$/u.test(texto)))
      ) {
        pacotes.push("*");
      } else soltas.push(texto);
      continue;
    }
    const valorDe = (dita: RegExpExecArray): Palavra => {
      const junto = dita[1] ?? dita[2];
      if (junto !== undefined) return { ...palavra, texto: junto };
      indice += 1;
      return args[indice] ?? VAZIA;
    };
    const dePasta = pasta?.exec(texto);
    const dePacote = pacote?.exec(texto);
    if (dePasta != null) {
      talvezAqui ||= jaDisse();
      vai.push(valorDe(dePasta));
    } else if (dePacote != null) {
      talvezAqui ||= jaDisse();
      const valor = valorDe(dePacote);
      pacotes.push(valor.dinamica && !/^[^$`]*\*[^$`]*$/u.test(valor.texto) ? "*" : valor.texto);
    } else if (TODOS.get(programa)?.test(texto) === true) {
      talvezAqui ||= jaDisse();
      pacotes.push("*");
    } else if (programa === "pnpm" && /^(?:-w|--workspace-root)$/u.test(texto)) naRaiz = true;
    else if (COM_VALOR.test(texto)) indice += 1;
  }
  // `npm exec` finds the program there, and runs it here.
  talvezAqui ||=
    vai.length > 0 &&
    (programa === "npx" || (programa === "npm" && /^(?:exec|x)$/u.test(soltas[0] ?? "")));
  return { vai, pacotes, naRaiz, talvezAqui };
};
