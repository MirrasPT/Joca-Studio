import * as Schema from "effect/Schema";

import {
  AssistantId,
  EnvironmentId,
  IsoDateTime,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { JOCA_REQUEST_MAX, JocaRequestHidden } from "./jocaRotinas.ts";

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
  state: Schema.Literals(["open", "approved", "used", "declined", "expired"]),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type JocaPermissionRequest = typeof JocaPermissionRequest.Type;

export const JocaPermissionsSnapshot = Schema.Struct({
  permissions: Schema.Array(JocaPermission),
  /** Only the open ones. */
  requests: Schema.Array(JocaPermissionRequest),
});
export type JocaPermissionsSnapshot = typeof JocaPermissionsSnapshot.Type;

export const JocaPermissionsSubscribeInput = Schema.Struct({
  assistantId: Schema.optional(AssistantId),
});
export type JocaPermissionsSubscribeInput = typeof JocaPermissionsSubscribeInput.Type;

export const JocaPermissionDecideInput = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  decision: Schema.Literals(["once", "always", "decline"]),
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

export const JocaAssistantsSuspendInput = Schema.Struct({ suspended: Schema.Boolean });
export type JocaAssistantsSuspendInput = typeof JocaAssistantsSuspendInput.Type;

export const JocaAssistantsSuspendResult = Schema.Struct({
  suspendedAt: Schema.NullOr(IsoDateTime),
});
export type JocaAssistantsSuspendResult = typeof JocaAssistantsSuspendResult.Type;

/** What the machine a bot runs on asks the machine its assistant lives on. */
export const JocaPermissionPeerInput = Schema.Struct({
  assistantId: AssistantId,
  threadId: ThreadId,
  capability: JocaCapability,
  target: JocaPermissionTarget,
  tool: TrimmedNonEmptyString,
  callKey: TrimmedNonEmptyString,
  description: Schema.String.check(Schema.isMaxLength(300)),
  recipientHashes: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type JocaPermissionPeerInput = typeof JocaPermissionPeerInput.Type;

export const JocaPermissionPeerResult = Schema.Struct({
  answer: Schema.Literals(["allow", "deny", "ask"]),
});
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
