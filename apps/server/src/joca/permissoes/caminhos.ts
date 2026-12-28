// oxlint-disable-next-line effecttsgo/node-builtin-import -- Where a path really leads, asked once per folder.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure path arithmetic, on either system's paths.
import * as NodePath from "node:path";

const eWindows = (caminho: string) =>
  /^[a-z]:(?:[\\/]|$)/i.test(caminho) || /^[\\/]{2}/.test(caminho);
/** A whole path with `/` between its folders. Where `\\` is a letter of a name, it stays. */
const barras = (caminho: string) =>
  NodePath.sep === "\\" || /^(?:[a-z]:(?:[\\/]|$)|\\)/iu.test(caminho)
    ? caminho.replaceAll("\\", "/")
    : caminho;

/**
 * On another computer: only looking for it goes to the network, and holds this one until it answers.
 * `\\?\C:\x` and `\\localhost\C$\x` are this one. On other systems two bars are one.
 */
const naRede = (caminho: string): boolean =>
  NodePath.sep === "\\" &&
  caminho
    .replaceAll("\\", "/")
    .replace(/^\/\/[?.]\/UNC\//iu, "//")
    .replace(/^\/\/[?.]\//u, "")
    .replace(/^\/\/(?:localhost|127\.0\.0\.1)\/([a-z])\$(?=\/|$)/iu, "$1:")
    .startsWith("//");

/** As Windows opens it: without the dots and spaces that end a name, nor what comes after `:`. */
const comoAbre = (caminho: string): string =>
  NodePath.sep === "\\"
    ? caminho
        .replace(/(?<=[\\/][^\\/:]+):[^\\/]*/gu, "")
        .replace(/(?<=[^\\/. ])[. ]+(?=[\\/]|$)/gu, "")
    : caminho;

/**
 * A Mac opens the whole disk again under these names, and `realpath` keeps them. The empty text is
 * the disk itself.
 */
const semVoltaDoMac = (caminho: string): string =>
  caminho.replace(/^(?:\/+(?:System\/+Volumes\/+Data|\.nofollow|\.resolve\/+\d+))+(?=\/|$)/iu, "");

/** As many links as a system follows in one path before it gives up. */
const MAX_ATALHOS = 40;

const realDe = (caminho: string): string | null => {
  try {
    return barras(NodeFS.realpathSync.native(caminho));
  } catch {
    return null;
  }
};

/** Where a link leads, as it is written in it; null when it is no link, or is not there. */
const destinoDoAtalho = (caminho: string): { readonly destino: string | null } | null => {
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

/** No path has it. */
const SEM_FIM = "\0";

/** Where a path that is there leads; null when it is not there. */
const ondeLeva = (inicio: string): string | null => {
  const la = realDe(/^[a-z]:$/i.test(inicio) ? `${inicio}/` : inicio);
  const atalho = la === null ? destinoDoAtalho(inicio) : null;
  if (atalho === null) return la;
  const pasta = realDe(NodePath.posix.dirname(inicio));
  return atalho.destino === null || pasta === null
    ? SEM_FIM
    : (seguirSolto(pasta, atalho.destino, { restam: MAX_ATALHOS }) ?? SEM_FIM);
};

/**
 * With every link and short Windows name (`PASTA~1`) followed, up to the first part that does not
 * exist. A link that cannot be followed gives the whole disk, which is inside no folder.
 */
export const caminhoReal = (escrito: string): string => {
  // Longer than any path: a text.
  if (naRede(escrito) || escrito.length > 4096) return barras(escrito);
  const caminho = barras(semVoltaDoMac(comoAbre(escrito)) || "/");
  const partes = caminho.split("/");
  for (let ate = partes.length; ate > 0; ate -= 1) {
    const inicio = partes.slice(0, ate).join("/");
    if (inicio === "") break;
    const real = ondeLeva(inicio);
    if (real === SEM_FIM) return "/";
    // Not there: ask about the folder above.
    if (real === null) continue;
    const seguido = [semVoltaDoMac(real).replace(/\/$/, ""), ...partes.slice(ate)].join("/");
    // The whole disk has a name too: an empty one would pass for a path that is not there.
    return /^(?:[a-z]:)?$/iu.test(seguido) ? `${seguido}/` : seguido;
  }
  return caminho;
};

/** Inside `pasta`; `nela`: or `pasta` itself. */
export const dentroDe = (caminho: string, pasta: string, nela = false): boolean => {
  const path = eWindows(pasta) ? NodePath.win32 : NodePath.posix;
  if (!path.isAbsolute(caminho)) return false;
  const relativo = path.relative(path.normalize(pasta), path.normalize(caminho));
  if (relativo === "") return nela;
  return relativo !== ".." && !/^\.\.[\\/]/.test(relativo) && !path.isAbsolute(relativo);
};
