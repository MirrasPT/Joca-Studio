/**
 * What the GitHub rule says of one tool call, whoever asks: the rules' brake, an assistant's
 * permissions or a provider that asks before it acts. One reading, so one call is asked about once.
 */
import { JocaGithubError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { registo } from "../assistente/reg/regras/classificar.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { lerPedidoDeComando, type PedidoDoFornecedor } from "../permissoes/classificar.ts";
import { acoesPorMcp } from "./ferramentasMcp.ts";
import { regraDoGithub } from "./regraRegisto.ts";
import { type GitAction, gitActionsOfCall } from "./terminal.ts";

/** A command Codex or Gemini asks about, as the terminal call the rule reads; else the same call. */
export const comoTerminal = (pedido: PedidoAoTravao): PedidoAoTravao => {
  if (pedido.superficie !== "fornecedor") return pedido;
  const { requestKind, prompt } = pedido.argumentos as PedidoDoFornecedor;
  if (requestKind !== "command") return pedido;
  const { comando, cwd } = lerPedidoDeComando(prompt ?? "");
  return {
    threadId: pedido.threadId,
    superficie: "claude",
    // Codex on Windows runs `"…\pwsh.exe" -Command '…'`, where `\` does not escape.
    ferramenta: /^\s*["']?[^"'\n]*\b(?:powershell|pwsh)\b/iu.test(comando) ? "PowerShell" : "Bash",
    argumentos: { command: comando },
    ...(cwd === undefined ? {} : { pasta: cwd }),
    ...(pedido.chamada === undefined ? {} : { chamada: pedido.chamada }),
  };
};

const FALAM_NO_GITHUB =
  /^(?:pull_request_(?:create|respond|review|update)|create_issue|comment_on_issue|set_issue_state)$/u;

/** The app's own tools for issues and pull requests, which can name anyone's repository. */
const daApp = ({ ferramenta, argumentos }: PedidoAoTravao): ReadonlyArray<GitAction> => {
  if (!FALAM_NO_GITHUB.test(ferramenta)) return [];
  const { url, repository, scope, host } = registo(argumentos) ?? {};
  if (typeof host === "string" && host.toLowerCase() !== "github.com") return [];
  const escrito = [url, repository, scope].find((um) => typeof um === "string");
  const dito =
    escrito === undefined
      ? null
      : /^(?:https:\/\/(?:www\.)?github\.com\/)?([\w.-]+\/[\w.-]+)(?:\/|$)/iu.exec(escrito)?.[1];
  // Another tracker's team or address.
  if (dito === undefined) return [];
  return [{ type: "talk", repo: dito, folder: null, what: ferramenta, tool: true }];
};

/** What this call does on GitHub that needs the owner. Fails when there is no rule to ask. */
export const acaoNoGithub = Effect.fn("JocaGithub.acaoNoGithub")(function* (
  pedido: PedidoAoTravao,
) {
  const chamada = comoTerminal(pedido);
  if (chamada.superficie === "fornecedor") return null;
  const acoes =
    chamada.superficie === "t3"
      ? [...daApp(chamada), ...gitActionsOfCall({ ...chamada, superficie: chamada.superficie })]
      : [
          ...(acoesPorMcp(chamada.ferramenta, chamada.argumentos) ?? []),
          ...gitActionsOfCall({ ...chamada, superficie: chamada.superficie }),
        ];
  if (acoes.length === 0) return null;
  const regra = regraDoGithub();
  if (regra === undefined) {
    return yield* new JocaGithubError({ detail: "The GitHub rule is not running." });
  }
  return yield* regra.avaliar(chamada, acoes);
});
