// JOCA: BARRA-CHATS — quem é bot (lançado por outro chat) e quanto espera até ao Arquivo.
import type { OrchestrationV2BotOrigin } from "./jocaBots.ts";
import { isListedThreadLineage, type OrchestrationV2AppThreadLineage } from "./orchestrationV2.ts";

// Wider than a Pick of the wire shell: clients keep an absent `bot` as null.
export interface JocaChatDoBotInput {
  readonly lineage: OrchestrationV2AppThreadLineage;
  readonly bot?: Pick<OrchestrationV2BotOrigin, "promotedAt"> | null | undefined;
}

/** A bot stays one while the person talks in it; only promoting it makes it an ordinary chat. */
export const eChatDoBot = (thread: JocaChatDoBotInput): boolean =>
  isListedThreadLineage(thread.lineage) && thread.bot != null && thread.bot.promotedAt === null;

/** How long a bot that finished well stays in its chat's list before it is archived. */
export const JOCA_BOT_ARQUIVO_ESPERA_MS = 24 * 60 * 60_000;
