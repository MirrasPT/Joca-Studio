import type { AssistantId, EnvironmentId } from "@t3tools/contracts";

/** Who answers for what a chat does: nobody but the person, or an assistant with its permissions. */
export type AutoridadeDoFio = (
  | { readonly tipo: "nenhuma" }
  | {
      readonly tipo: "assistente";
      /** Null when it could not be read: an assistant with no permission at all, so it always asks. */
      readonly assistantId: AssistantId | null;
      /** The machine the assistant lives on; null: this one. */
      readonly environmentId: EnvironmentId | null;
      readonly papel: "main" | "routine" | "bot" | "other";
    }
) & {
  /** A bot nobody promoted that no assistant launched: still, no person drives this chat. */
  readonly bot?: true;
};

export const SEM_AUTORIDADE: AutoridadeDoFio = { tipo: "nenhuma" };

export const AUTORIDADE_ILEGIVEL: AutoridadeDoFio = {
  tipo: "assistente",
  assistantId: null,
  environmentId: null,
  papel: "other",
};

/** What decides a chat's authority, as read from the database for that chat alone. */
export interface FactosDoFio {
  readonly mainOf: AssistantId | null;
  readonly bot: {
    /** By the person. One an agent promoted, or opened as a chat, keeps its assistant's limits. */
    readonly promoted: boolean;
    readonly assistantId: AssistantId | null;
    readonly environmentId: EnvironmentId | null;
  } | null;
  /** Whose routine started the turn. In that same chat, a turn the person starts is not one. */
  readonly routineOf: AssistantId | null;
  /** Set only for a subagent. */
  readonly subagentOf: string | null;
  readonly folderOf: AssistantId | null;
}

/** The first rule that applies wins. `"parent"`: a subagent has the authority of the chat above it. */
export const decidirAutoridade = (factos: FactosDoFio): AutoridadeDoFio | "parent" => {
  const local = (assistantId: AssistantId, papel: "main" | "routine" | "other") =>
    ({ tipo: "assistente", assistantId, environmentId: null, papel }) as const;
  if (factos.mainOf !== null) return local(factos.mainOf, "main");
  if (factos.bot?.promoted === true) return SEM_AUTORIDADE;
  if (factos.routineOf !== null) return local(factos.routineOf, "routine");
  if (factos.bot !== null && factos.bot.assistantId !== null) {
    return {
      tipo: "assistente",
      assistantId: factos.bot.assistantId,
      environmentId: factos.bot.environmentId,
      papel: "bot",
    };
  }
  if (factos.subagentOf !== null) return "parent";
  const autoridade = factos.folderOf === null ? SEM_AUTORIDADE : local(factos.folderOf, "other");
  return factos.bot === null ? autoridade : { ...autoridade, bot: true };
};
