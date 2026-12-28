import {
  type AssistantId,
  type JocaPermission,
  type JocaPermissionRequest,
  type JocaPermissionSetInput,
  type JocaRequestHidden,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { textoCortado } from "@t3tools/shared/approvalText";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/**
 * The accounts each assistant may use. Only a machine from before 1.1.4 still has requests in it.
 * Each app builds it once, beside its connection runtime.
 */
export const createJocaPermissionsAtoms = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) =>
  createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:joca:permissions:live",
    tag: WS_METHODS.jocaPermissionsSubscribe,
  });

/**
 * All of a request whose card hides or cuts something, and the proof to answer it with. It may hold
 * a secret, so nothing keeps it once its card is gone.
 */
export const createJocaRequestReadAtoms = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) =>
  createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:joca:request-read",
    tag: WS_METHODS.jocaRequestRead,
    staleTimeMs: 0,
    idleTtlMs: 0,
  });

/** What a card draws of a request, and whether its yes may be offered. */
export interface RequestReading {
  readonly text: string;
  /** All of it is on the screen. */
  readonly shown: boolean;
  /** The person has to ask for what is hidden. What is only cut comes by itself. */
  readonly canShow: boolean;
  readonly proof: { readonly proof?: string };
}

export function readingOf(
  card: { readonly text: string; readonly hidden: JocaRequestHidden | undefined },
  asked: boolean,
  whole: { readonly text: string; readonly proof: string } | null,
): RequestReading {
  if (card.hidden === undefined) {
    return { text: card.text, shown: true, canShow: false, proof: {} };
  }
  const shown = whole !== null && !textoCortado(whole.text);
  return {
    text: shown ? whole.text : card.text,
    shown,
    canShow: card.hidden === "masked" && !asked,
    proof: shown ? { proof: whole.proof } : {},
  };
}

export const createJocaPermissionCommands = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) => ({
  decideByVoice: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:permission-decide-by-voice",
    tag: WS_METHODS.jocaPermissionDecideByVoice,
  }),
  set: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:permission-set",
    tag: WS_METHODS.jocaPermissionSet,
  }),
  suspend: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:assistants-suspend",
    tag: WS_METHODS.jocaAssistantsSuspend,
  }),
  history: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:assistant-activity-history",
    tag: WS_METHODS.jocaActivityHistory,
  }),
});

/**
 * The request a voice conversation in `threadId` speaks of: the oldest one made in that chat, on a
 * machine from before 1.1.4. `byVoice` is that machine's word on whether a spoken "yes" may approve it.
 */
export function permissionForVoice(
  requests: ReadonlyArray<JocaPermissionRequest>,
  threadId: ThreadId,
  now: number,
): { readonly request: JocaPermissionRequest; readonly byVoice: boolean } | null {
  const [request] = requests
    .filter(
      (item) =>
        item.state === "open" &&
        // As on the card: a request past its time is not read while the machine closes it.
        Date.parse(item.expiresAt) > now &&
        item.threadId === threadId &&
        item.threadEnvironmentId === null,
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (request === undefined) return null;
  const { capability } = request;
  const irreversible = capability === "pay" || capability === "buy" || capability === "delete";
  return { request, byVoice: request.byVoice === true && !irreversible };
}

export function splitPermissionTarget(target: string): {
  readonly kind: string;
  readonly name: string;
} {
  const at = target.indexOf(":");
  return at < 0
    ? { kind: target, name: "" }
    : { kind: target.slice(0, at), name: target.slice(at + 1) };
}

/** `npm:test@/dev/shop` is `npm test` in «shop»; null when the target is every program, or one nobody could read. */
export function permissionProgram(
  name: string,
): { readonly program: string; readonly folder: string | null } | null {
  if (name === "" || name === "unread") return null;
  const [program = name, path] = name.split(/@(?=[\\/]|[a-z]:)/iu);
  const folder = path?.split(/[\\/]/u).findLast((part) => part !== "");
  return { program: program.replace(":", " "), folder: folder ?? null };
}

const accountTarget = (accountId: string) => `connection:${accountId}`;

const accountRules = (permissions: ReadonlyArray<JocaPermission>, accountId: string) =>
  permissions.filter(
    ({ capability, target }) =>
      capability === "access" && (target === "*" || target === accountTarget(accountId)),
  );

export function accountAllowed(
  permissions: ReadonlyArray<JocaPermission>,
  accountId: string,
): boolean {
  const rules = accountRules(permissions, accountId);
  return rules.length > 0 && rules.every(({ effect }) => effect === "allow");
}

/** An imported assistant may have every account at once: only a refusal takes one of those off. */
export function accountInput(
  assistantId: AssistantId,
  accountId: string,
  allowed: boolean,
  permissions: ReadonlyArray<JocaPermission>,
): JocaPermissionSetInput {
  const everyAccount = accountRules(permissions, accountId).some(
    ({ target, effect }) => target === "*" && effect === "allow",
  );
  return {
    assistantId,
    capability: "access",
    target: accountTarget(accountId),
    effect: allowed ? "allow" : everyAccount ? "deny" : "ask",
  };
}
