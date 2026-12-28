/** What the app still tells apart in a tool call: the vault asks, and «stop everything» lets reads by. */
import { registo } from "../assistente/reg/regras/classificar.ts";
import { limparSegredos } from "../assistente/reg/segredos.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import type { Lingua } from "../gasto/frases.ts";

const PREFIXO_T3_NO_CLAUDE = "mcp__t3-code__";
const LEITURA_NA_APP =
  /^(?:list|read|get)_|_(?:read|list|status|search|overview|links|capabilities|logs|in_use|snapshot|observe|screenshot)$|^joca_(?:permissions|overview)$/;
const LEITURA_DO_CLAUDE = new Set([
  "Read",
  "Grep",
  "Glob",
  "LS",
  "NotebookRead",
  "WebSearch",
  "WebFetch",
  "TodoWrite",
]);
const LEITURA_DE_OUTRO_SERVIDOR = /^mcp__.+?__(?:get|list|read|search|fetch|show|preview)[_A-Z]/;

/** While everything is stopped, only what by its name changes nothing still runs. */
export const soLe = ({ superficie, ferramenta }: PedidoAoTravao): boolean =>
  superficie === "t3"
    ? LEITURA_NA_APP.test(ferramenta)
    : LEITURA_DO_CLAUDE.has(ferramenta) ||
      // The app's own tools are checked where they run.
      ferramenta.startsWith(PREFIXO_T3_NO_CLAUDE) ||
      LEITURA_DE_OUTRO_SERVIDOR.test(ferramenta);

/** Whether a call types something of the vault: the only one the app itself asks about. */
export const eDoCofre = ({ superficie, ferramenta, argumentos }: PedidoAoTravao): boolean =>
  superficie === "t3" &&
  (ferramenta === "joca_vault_signin" ||
    // A login asks by itself, as `joca_vault_signin`, once it is known which site is open.
    (ferramenta === "joca_vault_fill" && registo(argumentos)?.kind !== "login"));

const curto = (valor: unknown) =>
  typeof valor === "string" ? limparSegredos(valor).slice(0, 120) : "";

/** What a call of the vault reaches: `alvo` is what an assistant may have been refused for good. */
export const oQueQuerDoCofre = (
  { ferramenta, argumentos }: PedidoAoTravao,
  lingua: Lingua,
): { readonly alvo: string; readonly oQueFaz: string; readonly descricao: string } => {
  const args = registo(argumentos) ?? {};
  const pt = lingua === "pt";
  if (ferramenta !== "joca_vault_signin") {
    const qual = [curto(args.kind), curto(args.item)].filter((parte) => parte !== "").join(", ");
    return {
      alvo: "vault",
      oQueFaz: pt ? "usar o cofre" : "use the vault",
      descricao: pt
        ? `Preencher na página o que está guardado no cofre (${qual}).`
        : `Fill in the page with what is saved in the vault (${qual}).`,
    };
  }
  const site = URL.parse(String(args.site))?.host ?? (pt ? "um site" : "a site");
  const conta = curto(args.username);
  return {
    alvo: `vault:${site}`.slice(0, 200),
    oQueFaz: pt ? `usar o cofre em ${site}` : `use the vault on ${site}`,
    descricao: pt
      ? `Entrar em ${site}${conta === "" ? "" : ` com a conta «${conta}»`}, com a palavra-passe guardada.`
      : `Sign in to ${site}${conta === "" ? "" : ` with the account «${conta}»`}, with the saved password.`,
  };
};
