import type { JocaLogEntry } from "@t3tools/contracts";

/** What a log entry says it did, for each app to write in its language. */
export type JocaLogAction =
  | {
      readonly type: "changed" | "searched" | "secret" | "used" | "text";
      readonly what: string;
    }
  | { readonly type: "paid"; readonly amount: string; readonly where: string }
  | { readonly type: "turn" | "news" | "full" };

/** `mcp__shop__list_orders: {"page":1}` → `list orders`; null when the text is not a tool call. */
const toolCall = (action: string): string | null => {
  const name = /^([\w.-]+)(?:: [{["]|$)/.exec(action)?.[1];
  return name === undefined
    ? null
    : (name.split("__").at(-1) ?? name).replace(/^(?:t3|joca)_/, "").replaceAll("_", " ");
};

/** Reads the machine's fixed sentences, also the Portuguese ones written before they were in English. */
export function jocaLogAction({
  kind,
  action,
}: Pick<JocaLogEntry, "kind" | "action">): JocaLogAction {
  const text: JocaLogAction = { type: "text", what: action };
  switch (kind) {
    case "file":
      return { type: "changed", what: action.replace(/^(?:alterou|changed) /, "") };
    case "search":
      return { type: "searched", what: action.replace(/^(?:pesquisou|searched):? ?/, "") };
    case "secret":
      return { type: "secret", what: /«(.*)»/.exec(action)?.[1] ?? action };
    case "turn":
      return { type: "turn" };
    case "tool":
      return { type: "used", what: toolCall(action) ?? action };
    case "payment": {
      const [, amount, where] = /^pagar (.+) em (.+)$/.exec(action) ?? [];
      return amount === undefined || where === undefined ? text : { type: "paid", amount, where };
    }
    case "routine":
      return /^levou .*novidades? /.test(action) ? { type: "news" } : text;
    case "notice":
      return action === "registo cheio hoje" ? { type: "full" } : text;
    case "rule":
      return action.includes(": {") ? { type: "text", what: toolCall(action) ?? action } : text;
    default:
      return text;
  }
}
