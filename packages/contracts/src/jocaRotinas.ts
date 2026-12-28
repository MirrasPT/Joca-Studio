// JOCA: ROT — rotinas, avisos e push do JOCA.
import * as Schema from "effect/Schema";

import {
  AssistantId,
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
// JOCA: REG
import { JocaActionKind } from "./jocaRegisto.ts";
// JOCA: CONEXOES
import { JocaConnectionId } from "./jocaConexoes.ts";
import {
  ScheduledTaskAssistantDelivery,
  ScheduledTaskRunStatus,
  ScheduledTaskSchedule,
} from "./scheduledTask.ts";
import {
  JOCA_PROACTIVITY_DEFAULT,
  JocaDecisionProvider,
  JocaProactivity,
  JocaTimeOfDay,
} from "./jocaDefinicoes.ts";

export { JOCA_PROACTIVITY_DEFAULT, JocaDecisionProvider, JocaProactivity, JocaTimeOfDay };

const JOCA_ROUTINE_MIN_INTERVAL_MS = 600_000;

export const JocaRoutineSchedule = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("interval"),
    everyMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(JOCA_ROUTINE_MIN_INTERVAL_MS)),
  }),
  Schema.Struct({
    type: Schema.Literal("fixed_time"),
    timeOfDay: JocaTimeOfDay,
    weekdays: Schema.optional(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
    ),
    timeZone: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  }),
  // Validated by the T3 upsert.
  Schema.Struct({ type: Schema.Literal("once"), runAt: TrimmedNonEmptyString }),
]);
export type JocaRoutineSchedule = typeof JocaRoutineSchedule.Type;

export const JocaRoutineCheckKind = Schema.Literals([
  "always",
  "page",
  "email",
  "workers",
  "morning",
  // JOCA: JOCA-V2 — the connectors of Onda 3B.
  "gmail",
  // JOCA: TAREFAS — the task service the owner connected.
  "tasks",
  // JOCA: JOCA-V2
  "webhook",
  // JOCA: TAREFAS — saved by another version: kept as written and never run. No draft may ask for it.
  "unconnected",
]);
export type JocaRoutineCheckKind = typeof JocaRoutineCheckKind.Type;

export const JocaRoutineCheck = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("always") }),
  Schema.Struct({
    kind: Schema.Literal("page"),
    url: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
    contains: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  }),
  Schema.Struct({
    kind: Schema.Literal("email"),
    from: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
    subject: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  }),
  Schema.Struct({
    kind: Schema.Literal("workers"),
    stalledMinutes: Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 240 })),
  }),
  Schema.Struct({ kind: Schema.Literal("morning") }),
  // JOCA: JOCA-V2 — a Gmail account already linked for `joca_consult`; `query` uses Gmail search syntax.
  Schema.Struct({
    kind: Schema.Literal("gmail"),
    // JOCA: CONEXOES — any Google account in Settings → Connections (`personal`, `trabalho`, …).
    account: JocaConnectionId,
    query: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(500))),
  }),
  // JOCA: TAREFAS — the connected task service; each flag left out counts as on.
  Schema.Struct({
    kind: Schema.Literal("tasks"),
    newAssigned: Schema.optional(Schema.Boolean),
    dueToday: Schema.optional(Schema.Boolean),
    overdue: Schema.optional(Schema.Boolean),
    statusChanges: Schema.optional(Schema.Boolean),
  }),
  // JOCA: JOCA-V2 — a JSON or RSS endpoint; `secretName` names a vault secret sent as a header.
  Schema.Struct({
    kind: Schema.Literal("webhook"),
    url: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
    format: Schema.Literals(["json", "rss"]),
    secretName: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
    /** Header that carries the secret; default `Authorization` (as `Bearer <secret>`). */
    secretHeader: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
    /** JSON only: dotted path to the list of items, e.g. `data.orders`; default the root. */
    itemsPath: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
    /** JSON only: dotted path, inside an item, to its id; default `id` (RSS uses guid or link). */
    idPath: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  }),
]);
export type JocaRoutineCheck = typeof JocaRoutineCheck.Type;

// JOCA: JOCA-V2 — where a routine's news goes: JOCA's chat, a notice, or both.
export const JocaRoutineDelivery = Schema.Literals(["chat", "notice", "both"]);
// JOCA: JOCA-V2
export type JocaRoutineDelivery = typeof JocaRoutineDelivery.Type;

// JOCA: JOCA-V2 — the default when a routine does not say: the watch and the morning summary
// stay notices; everything else comes to JOCA's chat.
export const jocaRoutineDeliveryDefault = (kind: JocaRoutineCheckKind): JocaRoutineDelivery =>
  kind === "workers" || kind === "morning" ? "notice" : "chat";

export const JocaRoutineStopWhen = Schema.Struct({
  contains: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  until: Schema.optional(IsoDateTime),
  maxFires: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))),
});
export type JocaRoutineStopWhen = typeof JocaRoutineStopWhen.Type;

// JOCA: JOCA-V2 — Onda 3B adds the task service and orders presets.
export const JocaRoutinePreset = Schema.Literals([
  "workers",
  "email",
  "morning",
  "tasks",
  "orders",
]);
export type JocaRoutinePreset = typeof JocaRoutinePreset.Type;

export const JocaRoutineDraft = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  instructions: TrimmedNonEmptyString.check(Schema.isMaxLength(4000)),
  schedule: JocaRoutineSchedule,
  check: JocaRoutineCheck,
  stopWhen: Schema.optional(JocaRoutineStopWhen),
  /** Default 6. */
  maxPerHour: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 }))),
  // JOCA: JOCA-V2 — left out: `jocaRoutineDeliveryDefault(check.kind)`.
  delivery: Schema.optional(JocaRoutineDelivery),
  run: Schema.optional(ScheduledTaskAssistantDelivery),
});
export type JocaRoutineDraft = typeof JocaRoutineDraft.Type;

// JOCA: ROT-TAREFAS — what JOCA does around any scheduled task, set by the owner in Settings → Scheduled
// tasks: a check before it runs, where the news goes, the hourly limit and when to stop.
export const JocaRoutineConfig = Schema.Struct({
  check: JocaRoutineCheck,
  /** Left out: `jocaRoutineDeliveryDefault(check.kind)`. */
  delivery: Schema.optional(JocaRoutineDelivery),
  /** Default 6. */
  maxPerHour: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 }))),
  stopWhen: Schema.optional(JocaRoutineStopWhen),
});
// JOCA: ROT-TAREFAS
export type JocaRoutineConfig = typeof JocaRoutineConfig.Type;

// JOCA: ROT-TAREFAS — `config: null` takes the check off (a task outside JOCA's project loses its
// routine file; one of JOCA's own routines keeps it, with no check).
export const JocaScheduledRoutineSetInput = Schema.Struct({
  id: ScheduledTaskId,
  config: Schema.NullOr(JocaRoutineConfig),
});
// JOCA: ROT-TAREFAS
export type JocaScheduledRoutineSetInput = typeof JocaScheduledRoutineSetInput.Type;

export const JocaRoutineProposal = Schema.Struct({
  operation: Schema.Literals(["create", "update", "delete"]),
  routineId: Schema.NullOr(ScheduledTaskId),
  /** Null on delete. */
  draft: Schema.NullOr(JocaRoutineDraft),
  /** Update and delete: the routine as it is now, for the card. */
  before: Schema.NullOr(JocaRoutineDraft),
  /** The chat the proposal came from. */
  threadId: Schema.NullOr(ThreadId),
  /** Whether a yes also turns it on or off. Left out: a change keeps it as it is. */
  enabled: Schema.optional(Schema.Boolean),
});
export type JocaRoutineProposal = typeof JocaRoutineProposal.Type;

export const JocaNoticeKind = Schema.Literals(["done", "needsYou", "alarm"]);
export type JocaNoticeKind = typeof JocaNoticeKind.Type;

export const JocaNoticeStatus = Schema.Literals([
  "open",
  "approved",
  "declined",
  "expired",
  "seen",
]);
export type JocaNoticeStatus = typeof JocaNoticeStatus.Type;

export const JocaNoticeAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("approval"),
    threadId: ThreadId,
    requestId: RuntimeRequestId,
  }),
  /** Only "Open": the owner answers in the thread. */
  Schema.Struct({
    type: Schema.Literal("question"),
    threadId: ThreadId,
    requestId: RuntimeRequestId,
  }),
  Schema.Struct({ type: Schema.Literal("proposal"), proposal: JocaRoutineProposal }),
  // JOCA: REG
  Schema.Struct({
    // JOCA: REG
    type: Schema.Literal("rule"),
    // JOCA: REG
    requestId: TrimmedNonEmptyString,
    // JOCA: REG
    threadId: ThreadId,
    // JOCA: REG
    actionKind: JocaActionKind,
    /**
     * Not one action: whether what another chat, a routine or a machine wrote to a chat in YOLO
     * mode counts for that turn. `body` is what it wrote.
     */
    order: Schema.optional(Schema.Boolean),
  }),
  // JOCA: REG
  Schema.Struct({ type: Schema.Literal("spendLimit"), cardId: TrimmedNonEmptyString }),
  // JOCA: COFRE-SRV — decided only by `joca.paymentDecide`, with a device's signature.
  Schema.Struct({ type: Schema.Literal("payment"), paymentId: TrimmedNonEmptyString }),
  // JOCA: COFRE-SRV — decided only by `joca.approverDecide`, with the computer's signature.
  Schema.Struct({ type: Schema.Literal("approver"), enrollmentId: TrimmedNonEmptyString }),
  Schema.Struct({
    type: Schema.Literal("permission"),
    requestId: TrimmedNonEmptyString,
    assistantId: AssistantId,
    /** Always false: "always" is only given in the chat. An app from before drew it when true. */
    canAlways: Schema.Boolean,
  }),
  /** A run that was due while the app was closed: run it now or not. */
  Schema.Struct({
    type: Schema.Literal("missed"),
    taskId: ScheduledTaskId,
    firstDueAt: IsoDateTime,
  }),
  /** A chat stopped because the vault's machine is off; it goes on by itself when that one is back. */
  Schema.Struct({
    type: Schema.Literal("vaultWait"),
    threadId: ThreadId,
    machine: Schema.String,
  }),
  /** A routine's run that goes on for hours with nobody watching: approve stops it. */
  Schema.Struct({ type: Schema.Literal("longRun"), threadId: ThreadId, runId: RunId }),
]);
export type JocaNoticeAction = typeof JocaNoticeAction.Type;

export const JocaNoticePoint = Schema.Struct({
  id: TrimmedNonEmptyString,
  category: Schema.Literals(["agenda", "email", "workers", "night", "notices"]),
  text: Schema.String.check(Schema.isMaxLength(300)),
  vote: Schema.NullOr(Schema.Literals(["up", "down"])),
});
export type JocaNoticePoint = typeof JocaNoticePoint.Type;

/**
 * What a card leaves out of a request until the person asks for all of it (`joca.requestRead`):
 * `masked` hides what may be a secret, `cut` leaves out what does not fit.
 */
export const JocaRequestHidden = Schema.Literals(["masked", "cut"]);
export type JocaRequestHidden = typeof JocaRequestHidden.Type;

/** What a card says about «always in this chat». Neither: a server from before it, or only once. */
export const JocaChatChoice = {
  /** What would go ahead without asking in this chat, in the person's language. */
  chatAlways: Schema.optional(Schema.String.check(Schema.isMaxLength(1000))),
  /** Publishing, deleting, paying and the like: asked for every time. */
  everyTime: Schema.optional(Schema.Boolean),
};

/** The longest request a card shows whole. A longer one is refused, never approved by its start. */
export const JOCA_REQUEST_MAX = 20_000;

export const JocaNotice = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: JocaNoticeKind,
  status: JocaNoticeStatus,
  title: Schema.String.check(Schema.isMaxLength(120)),
  body: Schema.String.check(Schema.isMaxLength(1200)),
  /** What a system notification says in place of the body, which may quote what was read. */
  lockBody: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  createdAt: IsoDateTime,
  urgent: Schema.Boolean,
  /** Created during quiet hours: no system notification and no push. */
  quiet: Schema.Boolean,
  /** A finished work calls only the device the person is using; left out: every device. */
  onlyOn: Schema.optional(Schema.Literals(["computer", "phone"])),
  /** Came in a restored backup: it stays quiet until the person turns work back on. */
  fromCopy: Schema.optional(Schema.Boolean),
  /** When it was called after all: it still waited for an answer as the quiet hours ended. */
  calledAt: Schema.optional(IsoDateTime),
  source: Schema.Struct({
    type: Schema.Literals([
      "routine",
      "workers",
      "checker",
      "proposal",
      "system",
      // JOCA: REG
      "rule",
      // JOCA: REG
      "spend",
      // JOCA: COFRE-SRV
      "payment",
    ]),
    routineId: Schema.optional(ScheduledTaskId),
    routineName: Schema.optional(Schema.String),
    /** A chat's own request or end; older clients read it as a system notice. */
    chat: Schema.optional(Schema.Boolean),
  }),
  /** `environmentId` null = this server. */
  target: Schema.optional(
    Schema.Struct({ environmentId: Schema.NullOr(EnvironmentId), threadId: ThreadId }),
  ),
  action: Schema.optional(JocaNoticeAction),
  expiresAt: Schema.optional(IsoDateTime),
  points: Schema.optional(Schema.Array(JocaNoticePoint)),
  /** Who it is about, so a muted project or assistant stays in the bell. */
  projectId: Schema.optional(ProjectId),
  assistantId: Schema.optional(AssistantId),
  /** Pays, buys or deletes: approved only by the card's own confirm step, never by a notification. */
  confirm: Schema.optional(Schema.Boolean),
  /** What the notice shows is not the whole request: no notification offers to approve it. */
  incomplete: Schema.optional(Schema.Boolean),
  ...JocaChatChoice,
  /**
   * Why `body` is not the whole request, when `joca.requestRead` gives it. Set together with
   * `incomplete`, so an app from before it only offers to decline.
   */
  hidden: Schema.optional(JocaRequestHidden),
  /** A finished work that ended in an error, whatever state of the chat the client still holds. */
  failed: Schema.optional(Schema.Boolean),
});
export type JocaNotice = typeof JocaNotice.Type;

export const JocaNoticesSnapshot = Schema.Struct({
  /** At most 100. */
  notices: Schema.Array(JocaNotice),
  openCount: NonNegativeInt,
});
export type JocaNoticesSnapshot = typeof JocaNoticesSnapshot.Type;

export const JocaNoticeDecideInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** What the person saw asked (`pedidoDoAviso`): a notice can move on to another request. */
  seen: TrimmedNonEmptyString,
  decision: Schema.Literals(["approve", "decline"]),
  /** Left out: once. "always" comes from an app from before, and is refused. "chat" needs `chatAlways`. */
  scope: Schema.optional(Schema.Literals(["once", "chat", "always"])),
  /** Sent only by the card's confirm step, which a notice with `confirm` requires to approve. */
  confirmed: Schema.optional(Schema.Boolean),
  /** From `joca.requestRead`: a notice with `hidden` is only approved by whoever read it whole. */
  proof: Schema.optional(TrimmedNonEmptyString),
});
export type JocaNoticeDecideInput = typeof JocaNoticeDecideInput.Type;

export const JocaNoticeVoteInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  pointId: TrimmedNonEmptyString,
  vote: Schema.NullOr(Schema.Literals(["up", "down"])),
});
export type JocaNoticeVoteInput = typeof JocaNoticeVoteInput.Type;

export const JocaNoticesMarkSeenInput = Schema.Struct({
  ids: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(100)),
});
export type JocaNoticesMarkSeenInput = typeof JocaNoticesMarkSeenInput.Type;

export const JocaPushRegisterInput = Schema.Struct({
  token: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
  platform: Schema.Literal("android"),
  label: Schema.String.check(Schema.isMaxLength(80)),
});
export type JocaPushRegisterInput = typeof JocaPushRegisterInput.Type;

export const JocaPushRegisterResult = Schema.Struct({ firebase: Schema.Boolean });
export type JocaPushRegisterResult = typeof JocaPushRegisterResult.Type;

export const JocaPushUnregisterInput = Schema.Struct({
  token: TrimmedNonEmptyString.check(Schema.isMaxLength(4096)),
});
export type JocaPushUnregisterInput = typeof JocaPushUnregisterInput.Type;

export const JocaCredentialName = Schema.Literals([
  "jev",
  "openai",
  "gemini",
  "email",
  "calendar",
  "firebase",
]);
export type JocaCredentialName = typeof JocaCredentialName.Type;

export const JocaRoutineSummary = Schema.Struct({
  id: ScheduledTaskId,
  name: Schema.String,
  enabled: Schema.Boolean,
  preset: Schema.NullOr(JocaRoutinePreset),
  check: JocaRoutineCheckKind,
  // JOCA: JOCA-V2 — always resolved by the server.
  delivery: JocaRoutineDelivery,
  schedule: ScheduledTaskSchedule,
  nextRunAt: Schema.NullOr(IsoDateTime),
  lastRunAt: Schema.NullOr(IsoDateTime),
  lastRunStatus: ScheduledTaskRunStatus,
  lastOutcome: Schema.NullOr(
    Schema.Struct({
      at: IsoDateTime,
      layer: Schema.Literals(["check", "decision", "joca"]),
      summary: Schema.String.check(Schema.isMaxLength(300)),
    }),
  ),
  blocked: Schema.NullOr(Schema.Literals(["missing-credential", "not-read-only", "stopped"])),
  threadId: Schema.NullOr(ThreadId),
  // JOCA: ROT-TAREFAS — the whole configuration, for the scheduled task's editor.
  config: Schema.optional(JocaRoutineConfig),
  assistantId: Schema.optional(AssistantId),
  run: Schema.optional(ScheduledTaskAssistantDelivery),
});
export type JocaRoutineSummary = typeof JocaRoutineSummary.Type;

export const JocaRoutineMissed = Schema.Struct({
  taskId: ScheduledTaskId,
  assistantId: AssistantId,
  firstDueAt: IsoDateTime,
  lastDueAt: IsoDateTime,
  missedCount: PositiveInt,
  /** The person said yes and it did not run: the question is open again, and says why. */
  stillOpen: Schema.optional(Schema.Literals(["hourly-limit", "failed"])),
});
export type JocaRoutineMissed = typeof JocaRoutineMissed.Type;

export const JocaRoutineMissedDecideInput = Schema.Struct({
  taskId: ScheduledTaskId,
  firstDueAt: IsoDateTime,
  decision: Schema.Literals(["run", "dismiss"]),
});
export type JocaRoutineMissedDecideInput = typeof JocaRoutineMissedDecideInput.Type;

export const JocaRoutineMissedDecideResult = Schema.Struct({
  /** `waiting`: it runs when the assistant finishes. `still-open`: it did not run, ask again. */
  status: Schema.Literals(["started", "waiting", "still-open", "dismissed", "already-decided"]),
  /** Why it did not start now, in words for the person. */
  notRun: Schema.optional(Schema.String),
});
export type JocaRoutineMissedDecideResult = typeof JocaRoutineMissedDecideResult.Type;

export const JocaRoutinesSnapshot = Schema.Struct({
  routines: Schema.Array(JocaRoutineSummary),
  decision: Schema.Struct({ chosen: JocaDecisionProvider, effective: JocaDecisionProvider }),
  credentials: Schema.Struct({
    jev: Schema.Boolean,
    openai: Schema.Boolean,
    gemini: Schema.Boolean,
    email: Schema.Boolean,
    calendar: Schema.Boolean,
    firebase: Schema.Boolean,
  }),
  push: Schema.Struct({ devices: NonNegativeInt }),
  timeZone: TrimmedNonEmptyString,
  // JOCA: ROT-TAREFAS — scheduled tasks whose result JOCA reads and tells the owner about.
  reportToJoca: Schema.optional(Schema.Array(ScheduledTaskId)),
  /** Runs still waiting for the person to say whether to run them now. */
  missed: Schema.optional(Schema.Array(JocaRoutineMissed)),
  // JOCA: TAREFAS — the connected task service, by the name the person gave it.
  tasksService: Schema.optional(Schema.Struct({ name: Schema.String })),
});
export type JocaRoutinesSnapshot = typeof JocaRoutinesSnapshot.Type;

export const JocaCredentialRemoveInput = Schema.Struct({ name: JocaCredentialName });
export type JocaCredentialRemoveInput = typeof JocaCredentialRemoveInput.Type;

/** `detail` is English like the neighbouring errors and never carries a secret. */
export class JocaRoutineError extends Schema.TaggedError<JocaRoutineError>()("JocaRoutineError", {
  reason: Schema.Literals(["unavailable", "not-found", "conflict", "invalid", "io", "provider"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
