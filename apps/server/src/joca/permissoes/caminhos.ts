// oxlint-disable-next-line effecttsgo/node-builtin-import -- Where a path really leads, asked once per deletion.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure path arithmetic, on either system's paths.
import * as NodePath from "node:path";

import { type Corrida, type Pasta, pastaDe } from "../comandos/ler.ts";
import type { Palavra } from "../comandos/palavras.ts";
import { comoAbre, naRede, semVoltaDoMac } from "../comandos/pasta.ts";
import { comTemporaria } from "../comandos/temporarias.ts";
import { gastar, lembrar } from "./orcamento.ts";

const eWindows = (caminho: string) =>
  /^[a-z]:(?:[\\/]|$)/i.test(caminho) || /^[\\/]{2}/.test(caminho);
/** Whether `\\` separates folders in this whole path. Elsewhere it is a letter of a name. */
export const comBarras = (caminho: string) =>
  NodePath.sep === "\\" || /^(?:[a-z]:(?:[\\/]|$)|\\)/iu.test(caminho);
/** A whole path with `/` between its folders, and its names as they are. */
export const barras = (caminho: string) =>
  comBarras(caminho) ? caminho.replaceAll("\\", "/") : caminho;
const GLOB = /[*?[{]/;

/** As many links as a system follows in one path before it gives up. */
const MAX_ATALHOS = 40;

const realDe = (caminho: string): string | null => {
  gastar();
  try {
    return barras(NodeFS.realpathSync.native(caminho));
  } catch {
    return null;
  }
};

/** Where a link leads, as it is written in it; null when it is no link, or is not there. */
const destinoDoAtalho = (caminho: string): { readonly destino: string | null } | null => {
  gastar();
  try {
    if (!NodeFS.lstatSync(caminho).isSymbolicLink()) return null;
  } catch {
    return null;
  }
  try {
    return { destino: NodeFS.readlinkSync(caminho) };
  } catch {
    return { destino: null };
  }
};

/**
 * Where a link to something that is not there leads: writing to it makes the file at the other end.
 * Step by step, because a `..` after a link goes up from where that link leads. Null when it cannot
 * be told: a cycle, or a link that cannot be read.
 */
const seguirSolto = (pasta: string, destino: string, voltas: { restam: number }): string | null => {
  if (--voltas.restam < 0) return null;
  const deWindows = eWindows(pasta);
  const escrito = deWindows
    ? destino.replaceAll("\\", "/").replace(/^\/\/[?.]\/(?=[a-z]:)/iu, "")
    : destino;
  const raiz = /^(?:[a-z]:)?\//iu.exec(escrito)?.[0];
  if (deWindows && escrito.startsWith("//")) return escrito;
  let aqui =
    raiz === undefined ? pasta : raiz === "/" && deWindows ? `${pasta.slice(0, 2)}/` : raiz;
  for (const parte of escrito.slice(raiz?.length ?? 0).split("/")) {
    if (parte === "" || parte === ".") continue;
    if (parte === "..") {
      aqui = NodePath.posix.dirname(aqui);
      continue;
    }
    const seguinte = `${aqui.replace(/\/$/, "")}/${parte}`;
    const real = realDe(seguinte);
    const atalho = real === null ? destinoDoAtalho(seguinte) : null;
    if (atalho === null) {
      aqui = real ?? seguinte;
      continue;
    }
    const la = atalho.destino === null ? null : seguirSolto(aqui, atalho.destino, voltas);
    if (la === null || naRede(la)) return la;
    aqui = la;
  }
  return aqui;
};

/**
 * A path is not a pattern. This one is a path: the name of one file, letter by letter, whatever
 * signs are in it. With every link and short Windows name (`PASTA~1`) followed, up to the first
 * part that does not exist. A link that cannot be followed gives the whole disk, which nobody may
 * write to or read without being asked.
 */
export const caminhoReal = (caminho: string): string =>
  // Longer than any path: code, or a text.
  naRede(caminho) || caminho.length > 4096
    ? barras(caminho)
    : lembrar(`real ${caminho}`, () => seguirCaminho(caminho, false));

/** The same for a pattern of names, up to the first part with a sign that may stand for others. */
export const padraoReal = (padrao: string): string =>
  naRede(padrao) || padrao.length > 4096
    ? padrao
    : lembrar(`padrao ${padrao}`, () => seguirCaminho(padrao, true));

/** No path has it. */
const SEM_FIM = "\0";

const seguirCaminho = (escrito: string, ePadrao: boolean): string => {
  const caminho = semVoltaDoMac(comoAbre(escrito)) || "/";
  const partes = barras(caminho).split("/");
  const primeiroGlob = ePadrao ? partes.findIndex((parte) => GLOB.test(parte)) : -1;
  for (let ate = primeiroGlob === -1 ? partes.length : primeiroGlob; ate > 0; ate -= 1) {
    const inicio = partes.slice(0, ate).join("/");
    if (inicio === "") break;
    const real = lembrar(`leva ${inicio}`, () => {
      const la = realDe(/^[a-z]:$/i.test(inicio) ? `${inicio}/` : inicio);
      const atalho = la === null ? destinoDoAtalho(inicio) : null;
      if (atalho === null) return la;
      const pasta = realDe(NodePath.posix.dirname(inicio));
      return atalho.destino === null || pasta === null
        ? SEM_FIM
        : (seguirSolto(pasta, atalho.destino, { restam: MAX_ATALHOS }) ?? SEM_FIM);
    });
    if (real === SEM_FIM) return "/";
    // Not there: ask about the folder above.
    if (real === null) continue;
    const seguido = [semVoltaDoMac(real).replace(/\/$/, ""), ...partes.slice(ate)].join("/");
    // The whole disk has a name too: an empty one would pass for a path that is not there.
    return /^(?:[a-z]:)?$/iu.test(seguido) ? `${seguido}/` : seguido;
  }
  return barras(caminho);
};

/** A whole disk: `/`, `C:/`. */
export const eRaiz = (caminho: string): boolean => /^(?:[a-z]:)?[\\/]*$/iu.test(caminho);

/** Inside `pasta`; `nela`: or `pasta` itself. */
export const dentroDe = (caminho: string, pasta: string, nela = false): boolean => {
  const path = eWindows(pasta) ? NodePath.win32 : NodePath.posix;
  if (!path.isAbsolute(caminho)) return false;
  const relativo = path.relative(path.normalize(pasta), path.normalize(caminho));
  if (relativo === "") return nela;
  return relativo !== ".." && !/^\.\.[\\/]/.test(relativo) && !path.isAbsolute(relativo);
};

/**
 * Folders of the system, what is in them included, and whole disks: `/Volumes` holds each one
 * plugged in. An «always» for one of these is for everything.
 */
const DO_SISTEMA =
  /^(?:(?:\/private)?\/(?:etc|var(?!\/folders\/))|\/(?:system|library|usr|opt|s?bin|applications|dev|cores|boot|lib\w*|proc|sys|root|run|srv|snap)|[a-z]:\/(?:windows|program ?files[^/]*|programdata))(?:\/|$)|^\/(?:private|(?:volumes|mnt)(?:\/[^/]+)?|media(?:\/[^/]+){0,2})\/?$|^[a-z]:\/?$/iu;
export const eDoSistema = (pasta: string): boolean => DO_SISTEMA.test(barras(pasta));

/** A glob that passes through a link (`atal?o/x`) leads wherever the link does. */
const passaPorAtalho = (caminho: string): boolean => {
  const partes = barras(caminho).split("/");
  for (const [indice, parte] of partes.entries()) {
    if (!GLOB.test(parte) || indice === partes.length - 1) continue;
    gastar();
    try {
      return NodeFS.readdirSync(partes.slice(0, indice).join("/"), { withFileTypes: true }).some(
        (entrada) => entrada.isSymbolicLink(),
      );
    } catch {
      return false;
    }
  }
  return false;
};

/** `file:///Users/x%20y` and `file://localhost/…` are paths of this computer. */
export const semFicheiro = (escrito: string): string => {
  const resto = /^file:(?:\/\/(?:localhost)?(?=\/))?(.*)$/isu.exec(escrito)?.[1];
  if (resto === undefined) return escrito;
  const caminho = resto.replace(/^\/(?=[a-z]:)/iu, "");
  try {
    return decodeURIComponent(caminho);
  } catch {
    return caminho;
  }
};

/** A path from the folder it is written in, whole and letter by letter; null when that is not known. */
export const lugarDe = (onde: Pasta, escrito: string): string | null => {
  if (escrito === "") return null;
  if (comBarras(onde ?? escrito)) {
    // As an option or a home folder, `pastaDe` would not take it.
    const texto = /^[~-]/u.test(escrito) ? `./${escrito}` : escrito;
    return pastaDe(onde, { texto, dinamica: false, parte: false });
  }
  if (onde === null && !escrito.startsWith("/")) return null;
  const inteiro = escrito.startsWith("/") ? escrito : `${onde}/${escrito}`;
  return NodePath.posix.normalize(inteiro).replace(/(?<=.)\/$/u, "");
};

/**
 * The same, twice when it goes up: some do it from the folder as it is written, and others, the
 * system among them, from where a link in it leads.
 */
export const comSubidas = (onde: Pasta, escrito: string): ReadonlyArray<string> => {
  const lugar = lugarDe(onde, escrito);
  if (lugar === null) return [];
  if (comBarras(lugar) || !/(?:^|\/)\.\.(?:\/|$)/u.test(escrito)) return [lugar];
  const inteiro = (escrito.startsWith("/") ? escrito : `${onde}/${escrito}`).replace(/\/+$/u, "");
  const [, pasta, nome] = /^(.*)\/([^/]+)$/su.exec(inteiro) ?? [];
  // The last name stays: it may be a link itself, and that is what is changed.
  const subido =
    pasta === undefined || nome === ".." || nome === "."
      ? caminhoReal(inteiro || "/")
      : `${caminhoReal(pasta || "/")}/${nome}`;
  return [...new Set([lugar, NodePath.posix.normalize(subido)])];
};

/**
 * Every place the text in the path field of a tool may be: as it is written, and as the tools that
 * know the home folder, addresses or blanks around a name would open it. All of them count.
 */
export const lugaresDe = (escrito: string, onde: Pasta, casa: string): ReadonlyArray<string> => {
  const formas = new Set([escrito, escrito.trim(), semFicheiro(escrito.trim())]);
  const lugares = [...formas].flatMap((forma) => [
    ...comSubidas(onde, forma),
    ...(/^~(?=[\\/]|$)/u.test(forma) ? comSubidas(casa, `./${forma.slice(1)}`) : []),
    // Written for Windows, whatever this computer is.
    ...(/^[a-z]:[\\/]/iu.test(forma) ? comSubidas(null, forma) : []),
  ]);
  return [...new Set(lugares)];
};

/** Whether the shell, or a program that finds files by itself (`abre`), reads signs in a word. */
export const ePadrao = ({ texto, dinamica }: Palavra, abre: boolean): boolean =>
  (dinamica || abre) && GLOB.test(texto);

/** Where a word of a command may lead, as the letters it has and, with a sign in it, as a pattern. */
export const reaisDe = (palavra: Palavra, onde: Pasta): ReadonlyArray<string> => {
  const padrao = pastaDe(onde, { ...palavra, dinamica: false });
  if (padrao === null) return [];
  return [
    ...new Set([
      ...comSubidas(onde, palavra.texto).map(caminhoReal),
      ...(/[*?[{\\]/.test(palavra.texto) ? [padraoReal(padrao)] : []),
    ]),
  ];
};

/** In one of `pastas`, both as it is written and where it leads. */
const estaDentro = (
  caminho: string,
  real: () => string,
  pastas: ReadonlyArray<string>,
  nela: boolean,
): boolean =>
  !naRede(caminho) &&
  pastas.some((pasta) => {
    const dela = caminhoReal(barras(pasta));
    return (
      // Written the long way: `/private/tmp` is `/tmp` on a Mac.
      (dentroDe(caminho, barras(pasta), nela) || dentroDe(caminho, dela, nela)) &&
      dentroDe(real(), dela, nela)
    );
  });

/** Whether every place a path of a tool may be is in one of `pastas`; none known, it is not. */
export const ficamDentro = (
  lugares: ReadonlyArray<string>,
  pastas: ReadonlyArray<string>,
  nela: boolean,
): boolean =>
  lugares.length > 0 &&
  lugares.every((lugar) => estaDentro(lugar, () => caminhoReal(lugar), pastas, nela));

/** Whether a path a command names stays in one of `pastas`, links followed; in doubt it does not. */
export const ficaDentro = (
  palavra: Palavra,
  onde: Pasta,
  pastas: ReadonlyArray<string>,
  nela: boolean,
  abre: boolean,
): boolean => {
  const semGlob = palavra.texto.replace(/[*?[\]]/g, "");
  if (palavra.dinamica && (/[$%`~{]/.test(semGlob) || semGlob === palavra.texto)) return false;
  const padrao = pastaDe(onde, { ...palavra, dinamica: false });
  if (padrao === null || !ficamDentro(comSubidas(onde, palavra.texto), pastas, nela)) return false;
  return (
    // PowerShell takes `\\` between folders wherever it runs.
    !(ePadrao(palavra, abre) || (abre && palavra.texto.includes("\\"))) ||
    (!passaPorAtalho(padrao) && estaDentro(padrao, () => padraoReal(padrao), pastas, nela))
  );
};

const APAGAM = new Set(
  "rm rmdir rd del erase unlink shred remove-item ri rimraf del-cli".split(" "),
);
/** In Bash they delete the name they are given; the others look for files themselves. */
const SO_O_NOME = /^(?:rm|rmdir|unlink|shred|find)$/u;
/** `del /q`: options of cmd. Anywhere else `/c` is a folder. */
const DO_CMD = new Set(["del", "erase", "rd", "rmdir"]);
/** Inside the folder too: all of it, its Git history, or the settings Git never keeps. */
const NAO_VOLTA = /^(?:\.[\\/])?(?:\*|\.\*|\.git|\.env(?:\.\w+)*)[\\/]?$/i;
const TESTES_DO_FIND = /^-(?:i?name|i?path|i?regex|type|size|empty|[acm]time|[acm]min|newer\w*)$/;
const SQL = /\bDROP\s+(?:TABLE|DATABASE)\b/i;

/**
 * What a program deletes outside the assistant's folders, as the card should show it; null when it
 * deletes nothing or only inside. In doubt it is outside, so the person is asked.
 */
export const apagaFora = (
  corrida: Corrida,
  pastas: ReadonlyArray<string>,
  temporarias: ReadonlyMap<string, string> = new Map(),
): string | null => {
  const { programa, linha } = corrida;
  const abre = corrida.shell !== "bash" || !SO_O_NOME.test(programa);
  const args = corrida.args.map((palavra) => comTemporaria(palavra, temporarias));
  if (APAGAM.has(programa)) {
    let soCaminhos = false;
    const caminhos = args.filter(({ texto }) => {
      if (soCaminhos) return true;
      if (texto === "--") {
        soCaminhos = true;
        return false;
      }
      return !(texto.startsWith("-") || (DO_CMD.has(programa) && /^\/{1,2}[a-z]$/i.test(texto)));
    });
    const fora = caminhos.filter(
      (caminho) =>
        NAO_VOLTA.test(caminho.texto) ||
        !corrida.pastas.every((onde) => ficaDentro(caminho, onde, pastas, false, abre)),
    );
    if (caminhos.length > 0 && fora.length === 0) return null;
    // Dozens of paths inside must not hide the one outside.
    return fora.length === 0 || fora.length === caminhos.length
      ? linha
      : `${programa} … ${fora.map(({ texto }) => texto).join(" ")}`;
  }
  switch (programa) {
    case "find": {
      const apaga = args.findIndex(({ texto }) => texto === "-delete");
      if (apaga === -1) return null;
      const fim = args.findIndex(({ texto }) => /^(?:-|\(|!)/.test(texto));
      const raizes = args.slice(0, fim);
      const soAlguns = args.some(({ texto }) => TESTES_DO_FIND.test(texto));
      const segue = args.some(({ texto }) => /^-(?:L|H|follow)$/.test(texto));
      const onde = raizes.length === 0 ? [{ texto: ".", dinamica: false, parte: false }] : raizes;
      return !segue &&
        onde.every((raiz) =>
          corrida.pastas.every((pasta) => ficaDentro(raiz, pasta, pastas, soAlguns, abre)),
        )
        ? null
        : linha;
    }
    case "git": {
      const comando = args.findIndex(({ texto }) => texto === "clean" || texto === "reset");
      if (
        comando === -1 ||
        args.slice(0, comando).some(({ texto }) => /^[a-z]/.test(texto) && !/[./\\=]/.test(texto))
      ) {
        return null;
      }
      const resto = args.slice(comando + 1).map(({ texto }) => texto);
      return args[comando]!.texto === "reset"
        ? resto.includes("--hard")
          ? linha
          : null
        : resto.some((arg) => arg === "--dry-run" || /^-[a-z]*n/.test(arg))
          ? null
          : linha;
    }
    case "echo":
    case "printf":
    case "grep":
    case "rg":
    case "gh":
      return null;
    default:
      if (/::delete$/.test(programa) || /\]::delete$/i.test(linha.split(" ")[0]!)) return linha;
      return SQL.test(linha) || corrida.entradas.some((texto) => SQL.test(texto)) ? linha : null;
  }
};

/** Inside text that is not read, words that delete files. */
export const APAGA_ESCONDIDO =
  /\brm\s+-|\brm\s+[./~\w]|\brmdir\b|\bdel\s+\/|Remove-Item|\bunlink\s|\bshred\s|\bgit\s+(?:clean|reset\s+--hard)\b|\bDROP\s+(?:TABLE|DATABASE)\b/i;
