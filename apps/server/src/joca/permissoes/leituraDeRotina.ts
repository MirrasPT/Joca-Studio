/**
 * What a routine does by itself. Its chat asks at every call, with nobody there to answer, and it
 * reads what strangers wrote. So only a call that needs no permission, writes nothing, reaches no
 * network and names nothing like a secret goes ahead: anything else waits, as before. Pure.
 */
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { registo } from "../assistente/reg/regras/classificar.ts";
import { lerPortaBash } from "../comandos/portaBash.ts";

/** Of the programs of `tabela.ts`, the ones that write no file and leave this computer alone. */
const SO_LEEM = new Set(
  "cat head tail sort uniq grep egrep fgrep rg wc nl cut tr rev tac column comm cmp diff hexdump xxd base64 md5 md5sum sha1sum sha256sum shasum cksum file sed jq ls tree du df stat readlink realpath basename dirname find test pwd date uptime whoami hostname arch sw_vers uname id which type echo printf true false".split(
    " ",
  ),
);
const GIT_SO_LE = new Set(
  "status log show diff ls-files ls-tree rev-parse rev-list shortlog blame describe".split(" "),
);
/** It goes through folders, and nobody sees which files it opened there. */
const LE_PASTAS: ReadonlyMap<string, RegExp> = new Map([
  ["rg", /^/u],
  ...["grep", "egrep", "fgrep", "diff"].map(
    (nome) => [nome, /^(?:-[a-zA-Z]*[rR]|--(?:recursive|directories))/u] as const,
  ),
]);
const TALVEZ_SEGREDO =
  /\.env|secret|segredo|credential|credenc|token|passw|palavra-passe|senha|private[_-]?key|\bchaves?\b|(?:\b|_)keys?\b|_history|cookie|login data|keychain|\.(?:pem|key|p12|pfx|jks|kdbx|asc|gpg|netrc|npmrc|pgpass|ssh|aws|gnupg|kube|docker)\b|id_(?:rsa|dsa|ecdsa|ed25519)/iu;

const soLeOComando = (comando: string): boolean => {
  const ordens = lerPortaBash(comando);
  return (
    ordens !== null &&
    ordens.length > 0 &&
    ordens.every(({ palavras, saidas }) => {
      const [programa, ...args] = palavras.map(({ texto }) => texto);
      return (
        saidas.every(({ texto }) => texto === "/dev/null") &&
        !palavras.some(({ solta, texto }) => solta && /[*?]/u.test(texto)) &&
        (programa === "git"
          ? GIT_SO_LE.has(args[0] ?? "")
          : SO_LEEM.has(programa!) &&
            !args.some((um) => LE_PASTAS.get(programa!)?.test(um)) &&
            !(programa === "sed" && args.some((um) => /^-[a-zA-Z]*i|^--in/u.test(um))))
      );
    })
  );
};

/** For a call the rules already found to need nothing (`classificar.ts`). */
export const soLeNaRotina = ({ superficie, ferramenta, argumentos }: PedidoAoTravao): boolean => {
  const dito = registo(argumentos);
  if (superficie !== "claude" || dito === undefined) return false;
  const texto = ferramenta === "Read" ? dito.file_path : dito.command;
  if (typeof texto !== "string" || TALVEZ_SEGREDO.test(texto)) return false;
  if (ferramenta === "Read") return true;
  return (
    ferramenta === "Bash" &&
    Object.keys(dito).every((campo) => /^(?:command|description|timeout)$/u.test(campo)) &&
    soLeOComando(texto)
  );
};
