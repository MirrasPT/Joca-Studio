/**
 * Asks before `preview_fill_login` fills anything: the card names the site the tab is really on and
 * the account the vault has for it, and the «yes» is for those two.
 */
import type { PreviewTabId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { registo } from "../assistente/reg/regras/classificar.ts";
import { travaoDasRegras } from "../assistente/reg/regras/travaoRegisto.ts";
import { MOTIVO_ERRO } from "../permissoes/frases.ts";
import { fillLoginFailureMessage } from "./fillLogin.ts";
import { executorDoCofre } from "./ligacoes.ts";

/** The names saved for a site; null when the vault does not answer, which the fill explains. */
const contasDe = async (origin: string): Promise<ReadonlyArray<string> | null> => {
  const resposta = await executorDoCofre()?.({ op: "sugerir", origin });
  const contas = resposta?.ok === true ? registo(resposta.valor)?.contas : undefined;
  return Array.isArray(contas)
    ? [
        ...new Set(
          contas.flatMap((conta) => {
            const username = registo(conta)?.username;
            return typeof username === "string" ? [username] : [];
          }),
        ),
      ]
    : null;
};

export const askToFillLogin = (input: {
  readonly threadId: ThreadId;
  readonly tabId: PreviewTabId | null;
  readonly url: string | null;
  readonly username: string | undefined;
}): Effect.Effect<{ readonly refused: string | null; readonly username?: string | undefined }> =>
  Effect.promise(async () => {
    const travao = travaoDasRegras();
    // Nobody can say whose chat this is, so nobody could have said yes.
    if (travao === undefined) return { refused: MOTIVO_ERRO };
    const url = URL.parse(input.url ?? "");
    if (input.tabId === null || (url?.protocol !== "https:" && url?.protocol !== "http:")) {
      return { refused: fillLoginFailureMessage({ ok: false, reason: "noPage" }) };
    }
    const contas = await contasDe(url.origin);
    const servem =
      input.username === undefined ? contas : contas?.filter((conta) => conta === input.username);
    if (servem?.length === 0) {
      return { refused: fillLoginFailureMessage({ ok: false, reason: "noLogin" }) };
    }
    // With several, the «yes» is only to know which there are: the next call names one, and asks.
    const username = servem?.length === 1 ? servem[0]! : input.username;
    const veredito = await travao.decidir({
      threadId: input.threadId,
      superficie: "t3",
      ferramenta: "joca_vault_signin",
      argumentos: {
        site: url.origin,
        tabId: input.tabId,
        ...(username === undefined ? {} : { username }),
      },
    });
    return { refused: veredito._tag === "Permitir" ? null : veredito.motivo, username };
  });
