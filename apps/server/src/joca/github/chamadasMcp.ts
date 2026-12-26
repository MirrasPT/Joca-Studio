/**
 * The MCP calls Codex and Gemini ask about, as they are: the card in the chat has only their text,
 * which does not say the branch. Kept in a module, like the rule that reads them (`regraRegisto.ts`).
 */
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { acoesPorMcp } from "./ferramentasMcp.ts";

export interface ChamadaPorMcp extends Pick<PedidoAoTravao, "ferramenta" | "argumentos"> {
  /** The chat's own mode would have let it through: stopped only for the GitHub rule to see it. */
  readonly soPelaRegra: boolean;
}

/** An answered request is not asked about again; what nobody reads leaves by the other end. */
const MAX = 200;
const chamadas = new Map<string, ChamadaPorMcp>();

export const guardarChamadaPorMcp = (requestId: string, chamada: ChamadaPorMcp): void => {
  chamadas.set(requestId, chamada);
  if (chamadas.size > MAX) chamadas.delete(chamadas.keys().next().value!);
};

export const chamadaPorMcp = (requestId: string): ChamadaPorMcp | undefined =>
  chamadas.get(requestId);

/** The app's own tools are checked where they run, so no other server may pass for it. */
export const nomePorMcp = (servidor: string, nome: string) =>
  `mcp__${servidor.replace(/^t3-code/u, "other-t3-code")}__${nome}`;

/** Whether it changes something on GitHub, so the rule has to see each one. */
export const mudaNoGithub = ({
  ferramenta,
  argumentos,
}: Pick<ChamadaPorMcp, "ferramenta" | "argumentos">): boolean =>
  (acoesPorMcp(ferramenta, argumentos)?.length ?? 0) > 0;
