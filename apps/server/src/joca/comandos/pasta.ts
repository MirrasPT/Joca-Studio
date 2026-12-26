/** Places on this computer, by the many names a command gives them. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- One synchronous look at the disk per `cd`, inside a pure read.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Which way this system writes a path.
import * as NodePath from "node:path";

const barras = (caminho: string) => caminho.replaceAll("\\", "/");

/**
 * One spelling, whichever way it was written: `/c/x` (Git Bash), `/mnt/c/x`, `C:\x`, `\\?\C:\x` and
 * `\\localhost\C$\x` are all `C:/x`. Whatever keeps or compares folders goes through here, so that
 * one folder is never taken for two.
 */
export const umaEscrita = (caminho: string): string =>
  barras(caminho)
    .replace(/^\/\/[?.]\/UNC\//iu, "//")
    .replace(/^\/\/[?.]\//u, "")
    .replace(/^\/\/(?:localhost|127\.0\.0\.1)\/([a-z])\$(?=\/|$)/iu, "$1:")
    .replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?=\/|$)/iu, "$1:");

export const DE_WINDOWS = /^[a-z]:(?=\/|$)/iu;

/**
 * A Mac opens the whole disk again under these names, and `realpath` keeps them. The empty text is
 * the disk itself.
 */
export const semVoltaDoMac = (caminho: string): string =>
  caminho.replace(/^(?:\/+(?:System\/+Volumes\/+Data|\.nofollow|\.resolve\/+\d+))+(?=\/|$)/iu, "");

/** `/tmp/x` in Git Bash on Windows: only there is it the temporary folder. */
export const semTmpDoGit = (caminho: string): string =>
  caminho.replace(/^\/tmp(?=\/|$)/u, () => barras(NodeOS.tmpdir()));

/**
 * On another computer: only looking for it goes to the network, and holds this one until it answers.
 * On other systems two bars are one.
 */
export const naRede = (caminho: string): boolean =>
  NodePath.sep === "\\" && umaEscrita(caminho).startsWith("//");

/** As Windows opens it: without the dots and spaces that end a name, nor what comes after `:`. */
export const comoAbre = (caminho: string): string =>
  NodePath.sep === "\\"
    ? caminho
        .replace(/(?<=[\\/][^\\/:]+):[^\\/]*/gu, "")
        .replace(/(?<=[^\\/. ])[. ]+(?=[\\/]|$)/gu, "")
    : caminho;

/** Windows drops them from the end of a name; `cd` in its shells does not find the folder then. */
export const ACABA_EM_PONTO = /(?:^|[\\/])(?!\.{1,2}(?:[\\/]|$))[^\\/]*[. ](?=[\\/]|$)/u;

/** Whether a `cd` into this folder is sure to work: it is there, and this account can open it. */
export const abrePasta = (caminho: string): boolean => {
  // The older PowerShell finds nothing past 260 letters.
  if (caminho.length > 240 || naRede(caminho) || ACABA_EM_PONTO.test(caminho)) return false;
  try {
    NodeFS.opendirSync(caminho).closeSync();
    NodeFS.accessSync(caminho, NodeFS.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * The variables every shell has for the person's own folders, by their names in capitals and as
 * that shell writes them. On Windows some people keep `AppData` elsewhere, so for this computer's
 * own home its values count.
 */
export const pastasDoAmbiente = (
  casa: string,
  shell: "bash" | "powershell",
): ReadonlyMap<string, string> => {
  const temporaria = NodeOS.tmpdir();
  if (!DE_WINDOWS.test(barras(casa))) {
    return new Map([
      ["HOME", casa],
      ["TMPDIR", temporaria],
    ]);
  }
  const inicio = barras(casa).replace(/\/$/u, "").replaceAll("/", "\\");
  const daqui = inicio.toLowerCase() === NodeOS.homedir().toLowerCase();
  const dados = (nome: string, padrao: string) =>
    (daqui ? process.env[nome] : undefined) ?? `${inicio}\\AppData\\${padrao}`;
  // Git Bash rewrites these for itself, and leaves the others as Windows has them.
  const doGit = shell === "bash";
  return new Map([
    [
      "HOME",
      doGit ? barras(inicio).replace(/^([a-z]):/iu, (_, um) => `/${um.toLowerCase()}`) : inicio,
    ],
    ["USERPROFILE", inicio],
    ["APPDATA", dados("APPDATA", "Roaming")],
    ["LOCALAPPDATA", dados("LOCALAPPDATA", "Local")],
    ["TEMP", doGit ? "/tmp" : temporaria],
    ["TMP", doGit ? "/tmp" : temporaria],
    ["TMPDIR", temporaria],
  ]);
};
