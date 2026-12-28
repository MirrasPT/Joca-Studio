import * as Schema from "effect/Schema";

import {
  AssistantId,
  EnvironmentId,
  IsoDateTime,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { JOCA_REQUEST_MAX, JocaChatChoice, JocaRequestHidden } from "./jocaRotinas.ts";

export const JocaCapability = Schema.Literals([
  "send",
  "publish",
  "delete",
  "pay",
  "buy",
  "access",
]);
export type JocaCapability = typeof JocaCapability.Type;

export const JocaPermissionTarget = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
export type JocaPermissionTarget = typeof JocaPermissionTarget.Type;

export const JocaPermission = Schema.Struct({
  id: TrimmedNonEmptyString,
  assistantId: AssistantId,
  capability: JocaCapability,
  target: JocaPermissionTarget,
  effect: Schema.Literals(["allow", "deny"]),
  source: Schema.Literals(["request", "settings", "legacy"]),
  grantedBy: Schema.String,
  grantedAt: IsoDateTime,
  lastUsedAt: Schema.NullOr(IsoDateTime),
});
export type JocaPermission = typeof JocaPermission.Type;

/** A kind of action, and the folder it is for: empty when the chat has none. */
export const JocaChatFamily = Schema.Struct({
  kind: Schema.String.check(Schema.isMaxLength(300)),
  folder: Schema.String.check(Schema.isMaxLength(1000)),
});
export type JocaChatFamily = typeof JocaChatFamily.Type;

/** What «always in this chat» would cover of a request, or that it is asked for every time. */
export const JocaChatAlways = Schema.Union([
  Schema.Struct({
    families: Schema.NonEmptyArray(JocaChatFamily).check(Schema.isMaxLength(8)),
    chat: Schema.String,
  }),
  Schema.Struct({ everyTime: Schema.Literal(true) }),
]);
export type JocaChatAlways = typeof JocaChatAlways.Type;

/** Something the owner allowed for good in one chat. */
export const JocaChatPermission = Schema.Struct({
  id: TrimmedNonEmptyString,
  threadId: ThreadId,
  threadEnvironmentId: Schema.NullOr(EnvironmentId),
  chat: Schema.String,
  phrase: Schema.String,
  grantedAt: IsoDateTime,
});
export type JocaChatPermission = typeof JocaChatPermission.Type;

/** The chats in YOLO mode, where only payments ask. */
export const JocaYoloChats = Schema.Struct({
  threadIds: Schema.Array(ThreadId),
  /** The owner turned it on before, so it is not explained again. */
  known: Schema.Boolean,
});
export type JocaYoloChats = typeof JocaYoloChats.Type;

export const JocaPermissionRequest = Schema.Struct({
  id: TrimmedNonEmptyString,
  assistantId: AssistantId,
  threadId: ThreadId,
  threadEnvironmentId: Schema.NullOr(EnvironmentId),
  capability: JocaCapability,
  target: JocaPermissionTarget,
  description: Schema.String.check(Schema.isMaxLength(300)),
  /**
   * Why `description` (marked with `…`) is not the whole request, when `joca.requestRead` gives it.
   * With the mark and without this, nobody can read all of it: it can only be declined.
   */
  hidden: Schema.optional(JocaRequestHidden),
  reason: Schema.Literals(["permission", "new-contact", "purchase"]),
  /** False for `pay`, `buy` and a new contact: those are only ever allowed once. */
  canAlways: Schema.Boolean,
  /** True when a spoken "yes" may approve it; absent from a server that does not say. */
  byVoice: Schema.optional(Schema.Boolean),
  /** A "yes" would not let it run, so a card only offers to decline. */
  onlyDecline: Schema.optional(Schema.Boolean),
  ...JocaChatChoice,
  state: Schema.Literals(["open", "approved", "used", "declined", "expired"]),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type JocaPermissionRequest = typeof JocaPermissionRequest.Type;

export const JocaPermissionsSnapshot = Schema.Struct({
  permissions: Schema.Array(JocaPermission),
  /** Only the open ones. */
  requests: Schema.Array(JocaPermissionRequest),
  /** Only when every assistant is asked for; absent from a server from before it. */
  chats: Schema.optional(Schema.Array(JocaChatPermission)),
  /** Left out by a server that does not know the mode: there it is not offered. */
  yolo: Schema.optional(JocaYoloChats),
});
export type JocaPermissionsSnapshot = typeof JocaPermissionsSnapshot.Type;

export const JocaPermissionsSubscribeInput = Schema.Struct({
  assistantId: Schema.optional(AssistantId),
});
export type JocaPermissionsSubscribeInput = typeof JocaPermissionsSubscribeInput.Type;

export const JocaPermissionDecideInput = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  /** "chat" only for a request with `chatAlways`. */
  decision: Schema.Literals(["once", "chat", "always", "decline"]),
  /** From `joca.requestRead`: a request with `hidden` is only approved by whoever read it whole. */
  proof: Schema.optional(TrimmedNonEmptyString),
});
export type JocaPermissionDecideInput = typeof JocaPermissionDecideInput.Type;

/** The `requestId` of a permission, or of the action of a notice. */
export const JocaRequestReadInput = Schema.Struct({ requestId: TrimmedNonEmptyString });
export type JocaRequestReadInput = typeof JocaRequestReadInput.Type;

/** All of an open request, as it will run. `proof` is good for it and for the device that asked. */
export const JocaRequestWhole = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(JOCA_REQUEST_MAX)),
  proof: TrimmedNonEmptyString,
});
export type JocaRequestWhole = typeof JocaRequestWhole.Type;

/** A spoken answer. Never "always", and only in the chat the request was made in. */
export const JocaPermissionVoiceInput = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  decision: Schema.Literals(["once", "decline"]),
  threadId: ThreadId,
});
export type JocaPermissionVoiceInput = typeof JocaPermissionVoiceInput.Type;

export const JocaPermissionDecideResult = Schema.Struct({ request: JocaPermissionRequest });
export type JocaPermissionDecideResult = typeof JocaPermissionDecideResult.Type;

const permissionSetFields = { assistantId: AssistantId, target: JocaPermissionTarget };

/** `ask` takes the permission off. Paying and buying can never be allowed for good. */
export const JocaPermissionSetInput = Schema.Union([
  Schema.Struct({
    ...permissionSetFields,
    capability: Schema.Literals(["send", "publish", "delete", "access"]),
    effect: Schema.Literals(["allow", "deny", "ask"]),
  }),
  Schema.Struct({
    ...permissionSetFields,
    capability: Schema.Literals(["pay", "buy"]),
    effect: Schema.Literals(["deny", "ask"]),
  }),
]);
export type JocaPermissionSetInput = typeof JocaPermissionSetInput.Type;

export const JocaPermissionSetResult = Schema.Struct({
  permissions: Schema.Array(JocaPermission),
});
export type JocaPermissionSetResult = typeof JocaPermissionSetResult.Type;

export const JocaChatPermissionRemoveInput = Schema.Struct({ id: TrimmedNonEmptyString });
export type JocaChatPermissionRemoveInput = typeof JocaChatPermissionRemoveInput.Type;

export const JocaChatPermissionRemoveResult = Schema.Struct({
  chats: Schema.Array(JocaChatPermission),
});
export type JocaChatPermissionRemoveResult = typeof JocaChatPermissionRemoveResult.Type;

export const JocaChatYoloSetInput = Schema.Struct({ threadId: ThreadId, on: Schema.Boolean });
export type JocaChatYoloSetInput = typeof JocaChatYoloSetInput.Type;

export const JocaChatYoloSetResult = Schema.Struct({ yolo: JocaYoloChats });
export type JocaChatYoloSetResult = typeof JocaChatYoloSetResult.Type;

export const JocaAssistantsSuspendInput = Schema.Struct({ suspended: Schema.Boolean });
export type JocaAssistantsSuspendInput = typeof JocaAssistantsSuspendInput.Type;

export const JocaAssistantsSuspendResult = Schema.Struct({
  suspendedAt: Schema.NullOr(IsoDateTime),
});
export type JocaAssistantsSuspendResult = typeof JocaAssistantsSuspendResult.Type;

/**
 * Where the machine an assistant lives on answers the machines its bots run on, signed in with the
 * link's own session as on `/mcp`.
 */
export const JOCA_PERMISSION_PEER_ROUTE = "/api/links/joca-permissions";

const peerFields = {
  /** The machine that asks. The answering one goes by the link's session whenever that says it. */
  environmentId: EnvironmentId,
  assistantId: AssistantId,
};
const peerCallFields = { ...peerFields, threadId: ThreadId, callKey: TrimmedNonEmptyString };

/** What the machine a bot runs on asks the machine its assistant lives on. */
export const JocaPermissionPeerInput = Schema.Union([
  /** What the assistant may do there, and which of these people it already wrote to. */
  Schema.Struct({
    ...peerFields,
    op: Schema.Literal("read"),
    /** Left out by a machine from before «always in this chat». */
    threadId: Schema.optional(ThreadId),
    /** The chat there it works for, asked whether it is in YOLO mode. */
    launcherThreadId: Schema.optional(ThreadId),
    contacts: Schema.Array(
      Schema.Struct({
        channel: JocaPermissionTarget,
        hashes: Schema.Array(TrimmedNonEmptyString),
      }),
    ),
  }),
  /** Uses up the «once» the person gave this very call. */
  Schema.Struct({ ...peerCallFields, op: Schema.Literal("spend") }),
  /** Shows the request to the person, on the assistant's machine. */
  Schema.Struct({
    ...peerCallFields,
    op: Schema.Literal("ask"),
    capability: JocaCapability,
    target: JocaPermissionTarget,
    tool: TrimmedNonEmptyString,
    reason: JocaPermissionRequest.fields.reason,
    description: JocaPermissionRequest.fields.description,
    whole: Schema.NullOr(
      Schema.Struct({
        text: Schema.String.check(Schema.isMaxLength(JOCA_REQUEST_MAX)),
        hidden: JocaRequestHidden,
      }),
    ),
    recipientHashes: Schema.NullOr(Schema.Array(TrimmedNonEmptyString)),
    routine: Schema.NullOr(Schema.String.check(Schema.isMaxLength(80))),
    confirm: Schema.Boolean,
    /** A "yes" would not let it run. */
    onlyDecline: Schema.Boolean,
    /** The agent did not say what it writes, so a notice only declines it. */
    unseen: Schema.Boolean,
    chatAlways: Schema.optional(JocaChatAlways),
    /** Asked about in YOLO mode too: it may be a payment. */
    yoloAsks: Schema.optional(Schema.Boolean),
  }),
  /** The owner put that chat in YOLO mode there: what waits here and is no payment needs no answer. */
  Schema.Struct({ ...peerFields, threadId: ThreadId, op: Schema.Literal("release") }),
  /** What became of the requests this machine made. */
  Schema.Struct({
    environmentId: EnvironmentId,
    op: Schema.Literal("answers"),
    requestIds: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(200)),
  }),
]);
export type JocaPermissionPeerInput = typeof JocaPermissionPeerInput.Type;

export const JocaPermissionPeerResult = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("read"),
    /** Everything is stopped there. */
    suspended: Schema.Boolean,
    /** The person chose there to be asked only before publishing, deleting or paying. */
    minimalApprovals: Schema.Boolean,
    /** Only what counts on another machine. */
    permissions: Schema.Array(JocaPermission),
    /** For each of `contacts`, whether all of them are known. */
    known: Schema.Array(Schema.Boolean),
    /** What the owner allowed for good in that chat. */
    chat: Schema.optional(Schema.Array(JocaChatFamily)),
    /** The chat of `launcherThreadId` is in YOLO mode, and so is whatever works for it. */
    yolo: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ op: Schema.Literal("spend"), spent: Schema.Boolean }),
  Schema.Struct({ op: Schema.Literal("release") }),
  /** Null: too many are open. */
  Schema.Struct({
    op: Schema.Literal("ask"),
    request: Schema.NullOr(
      Schema.Struct({ id: TrimmedNonEmptyString, noticeId: TrimmedNonEmptyString }),
    ),
  }),
  Schema.Struct({
    op: Schema.Literal("answers"),
    answers: Schema.Array(
      Schema.Struct({
        id: TrimmedNonEmptyString,
        answer: Schema.Literals(["open", "approved", "declined", "expired"]),
      }),
    ),
  }),
]);
export type JocaPermissionPeerResult = typeof JocaPermissionPeerResult.Type;

export class JocaPermissionError extends Schema.TaggedError<JocaPermissionError>()(
  "JocaPermissionError",
  {
    reason: Schema.Literals(["unavailable", "not-found", "conflict", "invalid", "forbidden", "io"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}
