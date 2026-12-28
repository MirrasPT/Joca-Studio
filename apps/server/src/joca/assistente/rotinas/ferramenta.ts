// JOCA: ROT — a ferramenta MCP `joca_routines`, só para o chat permanente de um assistente.
import {
  type AssistantId,
  IsoDateTime,
  JocaCredentialName,
  JocaRoutineCheckKind,
  // JOCA: JOCA-V2
  JocaRoutineDelivery,
  JocaRoutineDraft,
  OrchestratorMcpFailure,
  ScheduledTaskId,
  SecretRef,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

/** JOCA's own top-level chat, never a routine or a subagent. */
export const eChatPrincipalDoJoca = (
  scope: McpInvocationContext.McpInvocationScope | undefined,
): boolean =>
  scope?.thread !== undefined &&
  scope.thread.subagent !== true &&
  scope.joca === true &&
  scope.jocaRotina !== true;

/** Any chat that keeps memory: a bot only proposes, and `JocaMemoria` holds it to that. */
export const eChatComMemoria = (
  scope: McpInvocationContext.McpInvocationScope | undefined,
): boolean =>
  scope?.thread !== undefined && scope.thread.subagent !== true && scope.jocaRotina !== true;

// JOCA: FERRAMENTAS-PARA-TODOS — any chat the person drives: never a subagent, a routine run, a bot
// still to be promoted, or a chat whose assistant could not be read.
export const eChatDoDono = (scope: McpInvocationContext.McpInvocationScope | undefined): boolean =>
  eChatComMemoria(scope) && scope?.jocaBot !== true && scope?.assistant?.id !== null;

const quemChama = (): McpInvocationContext.McpInvocationScope | undefined => {
  const fiber = Fiber.getCurrent();
  return fiber
    ? Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext)
    : undefined;
};

// JOCA: FERRAMENTAS-PARA-TODOS — `McpSchema.EnabledWhen` for JOCA tools open to every chat.
export const soEmChatsDoDono = (): boolean => eChatDoDono(quemChama());
export const soEmChatsComMemoria = (): boolean => eChatComMemoria(quemChama());

/** `McpSchema.EnabledWhen`: only JOCA's main chat lists the tool. */
// JOCA: JOCA-CHEFE — exportado para `joca_overview`.
export const soNoChatPrincipalDoJoca = (): boolean => {
  const fiber = Fiber.getCurrent();
  return eChatPrincipalDoJoca(
    fiber
      ? Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext)
      : undefined,
  );
};

/**
 * The assistant whose permanent chat is calling; null: none, or one that could not be read. An id
 * left out is the assistant from before there were several.
 */
export const assistenteQueChama = (
  scope: McpInvocationContext.McpInvocationScope | undefined,
): { readonly id: AssistantId | undefined } | null => {
  if (scope?.assistant === undefined) return eChatPrincipalDoJoca(scope) ? { id: undefined } : null;
  const { id, role } = scope.assistant;
  return role === "main" && id !== null && eChatDoDono(scope) ? { id } : null;
};

const soEmAssistentes = (): boolean => {
  const fiber = Fiber.getCurrent();
  return (
    assistenteQueChama(
      fiber
        ? Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext)
        : undefined,
    ) !== null
  );
};

const JocaRoutinesTool = Tool.make("joca_routines", {
  description:
    // JOCA: JOCA-V2 — the checks and `delivery` of Onda 3, and pausing or redirecting by chat.
    "Reminders, alarms and routines of this assistant: this is how you do something later or again and again, and the app wakes you for it. " +
    "set_alarm: «remind me in 3 minutes», «wake me tomorrow at 7», «at 6 pm check X». Give `text` (what to say or do then) and either `inMinutes` or `at`, the person's local date and time with no offset (2027-07-01T09:00); an hour in another place takes that place's offset. It is set at once, no card. Then tell the person the `rings` it returns. " +
    "list: your routines and alarms, where their news goes and next runs. " +
    "propose: create, update or delete a routine (`operation`). Status done: it is already changed, so tell the person what you did. Status waiting_owner: the owner confirms a card and nothing changes before that. Only what they asked for. On update send in `routine` only what the owner asked to change: the rest stays, also whether it is on. After a task the owner may want repeated, offer to save it. " +
    "`routine.run`: message writes `instructions` in this chat at that time and you answer it (default for an alarm); bot works apart and brings back just the result (default for the rest). " +
    "Checks (`routine.check.kind`): gmail (`account`: a Google account id from joca_consult connections, no credential; optional `query` in Gmail search syntax, e.g. `from:joana OR encomenda`); email (IMAP credential; `from`, `subject`); tasks (the task service; `newAssigned`, `dueToday`, `overdue`, `statusChanges`, each left out = on); webhook (`url` of a JSON or RSS endpoint, `format` json or rss, `secretName` of a vault secret, `secretHeader` (default Authorization: Bearer), JSON `itemsPath` and `idPath`); page (`url`, `contains`); workers; morning; always (no check: runs each time). " +
    "Schedule: interval `everyMs` of at least 600000, fixed_time `timeOfDay` HH:MM with optional `weekdays` (`timeZone` only for an hour in another place), or once `runAt`, local time with no offset. " +
    "`routine.delivery`: chat (this chat, then a short notice; the default except workers and morning), notice (a notice and phone push only) or both. " +
    "Example: «check my work Gmail every 15 minutes and tell me here when a client or an order writes» is propose create with check {kind: gmail, account: work, query: ...}, schedule interval 900000 and delivery chat. " +
    "set_enabled (`enabled`: false pauses, true resumes) and set_delivery (`delivery`) change a routine at once, without a card: use them only when the owner asked for it in this chat. " +
    "save_credential: store a `secretRef` from `request_secret` (jev, openai, gemini; email with `user`; calendar iCal link; firebase service-account JSON).",
  parameters: Schema.Struct({
    // JOCA: JOCA-V2
    action: Schema.Literals([
      "set_alarm",
      "list",
      "propose",
      "save_credential",
      "set_enabled",
      "set_delivery",
    ]),
    text: Schema.optional(JocaRoutineDraft.fields.instructions),
    at: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(40))),
    inMinutes: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 527_040 })),
    ),
    operation: Schema.optional(Schema.Literals(["create", "update", "delete"])),
    routineId: Schema.optional(ScheduledTaskId),
    routine: Schema.optional(
      Schema.Struct({
        ...JocaRoutineDraft.fields,
        name: Schema.optional(JocaRoutineDraft.fields.name),
        instructions: Schema.optional(JocaRoutineDraft.fields.instructions),
        schedule: Schema.optional(JocaRoutineDraft.fields.schedule),
        check: Schema.optional(JocaRoutineDraft.fields.check),
      }),
    ),
    credential: Schema.optional(JocaCredentialName),
    secretRef: Schema.optional(SecretRef),
    user: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
    // JOCA: JOCA-V2
    enabled: Schema.optional(Schema.Boolean),
    // JOCA: JOCA-V2
    delivery: Schema.optional(JocaRoutineDelivery),
  }),
  success: Schema.Union([
    Schema.Struct({
      routines: Schema.Array(
        Schema.Struct({
          id: ScheduledTaskId,
          name: Schema.String,
          enabled: Schema.Boolean,
          check: JocaRoutineCheckKind,
          // JOCA: JOCA-V2
          delivery: JocaRoutineDelivery,
          nextRunAt: Schema.NullOr(IsoDateTime),
          lastOutcome: Schema.NullOr(Schema.String),
        }),
      ),
    }),
    // No notice id: an agent that had it could make a link that answers its own proposal.
    Schema.Struct({ status: Schema.Literal("waiting_owner") }),
    Schema.Struct({
      status: Schema.Literal("done"),
      operation: Schema.Literals(["create", "update", "delete"]),
      routineId: ScheduledTaskId,
      name: Schema.String,
    }),
    Schema.Struct({
      status: Schema.Literal("alarm_set"),
      routineId: ScheduledTaskId,
      runAt: Schema.String,
      /** The hour as saved, in the person's time zone. */
      rings: Schema.String,
    }),
    Schema.Struct({ saved: JocaCredentialName }),
  ]),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmAssistentes);

export const JocaRoutinesToolkit = Toolkit.make(JocaRoutinesTool);
