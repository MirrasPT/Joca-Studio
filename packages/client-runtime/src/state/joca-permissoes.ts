import {
  type AssistantId,
  type EnvironmentId,
  type JocaAssistant,
  type JocaPermission,
  type JocaPermissionDecideInput,
  type JocaPermissionRequest,
  type JocaPermissionSetInput,
  type JocaRequestHidden,
  type JocaYoloChats,
  type ProjectId,
  type ScopedThreadRef,
  type ServerProvider,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { textoCortado } from "@t3tools/shared/approvalText";
import { serveParaAssistentes } from "@t3tools/shared/jocaFornecedores";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { JocaAssistantHome } from "./joca-assistentes.ts";
import { resolveProviderInstanceDisplayName } from "./providerInstanceDisplay.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** What assistants may do, and what they are asking for. Each app builds it once, beside its connection runtime. */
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
  decide: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:permission-decide",
    tag: WS_METHODS.jocaPermissionDecide,
  }),
  decideByVoice: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:permission-decide-by-voice",
    tag: WS_METHODS.jocaPermissionDecideByVoice,
  }),
  set: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:permission-set",
    tag: WS_METHODS.jocaPermissionSet,
  }),
  removeFromChat: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:chat-permission-remove",
    tag: WS_METHODS.jocaChatPermissionRemove,
  }),
  setYolo: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:chat-yolo-set",
    tag: WS_METHODS.jocaChatYoloSet,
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

/** What the mode picker shows of YOLO: nothing before the chat exists, or on a machine that has no such mode. */
export const yoloInChat = (yolo: JocaYoloChats | undefined, threadId: ThreadId | null) =>
  yolo === undefined || threadId === null
    ? null
    : { on: yolo.threadIds.includes(threadId), explain: !yolo.known };

/** Picking a mode in a chat: another mode leaves YOLO, and the first time it is turned on it is explained. */
export async function pickChatMode<Mode extends string>(input: {
  readonly yolo: { readonly on: boolean; readonly explain: boolean };
  readonly picked: Mode | "yolo";
  readonly current: Mode;
  readonly explain: () => Promise<boolean>;
  /** False when the machine did not take it. */
  readonly setYolo: (on: boolean) => Promise<boolean>;
  readonly setMode: (mode: Mode) => void;
}) {
  const { yolo, picked } = input;
  if (picked === "yolo") {
    if (!yolo.on && (!yolo.explain || (await input.explain()))) await input.setYolo(true);
    return;
  }
  if (yolo.on && !(await input.setYolo(false))) return;
  if (picked !== input.current) input.setMode(picked);
}

/** The requests a chat shows: its own, and in an assistant's permanent chat everything it asks for. */
export function permissionRequestsForThread(
  requests: ReadonlyArray<JocaPermissionRequest>,
  assistants: ReadonlyArray<Pick<JocaAssistant, "id" | "mainThreadId">>,
  threadId: ThreadId,
  now: number,
): ReadonlyArray<JocaPermissionRequest> {
  const owner = assistants.find((assistant) => assistant.mainThreadId === threadId)?.id;
  return requests
    .filter(
      (request) =>
        request.state === "open" &&
        // The machine only closes it on its next round; the answer is refused meanwhile.
        Date.parse(request.expiresAt) > now &&
        (request.assistantId === owner ||
          (request.threadId === threadId && request.threadEnvironmentId === null)),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * The request a voice conversation in `threadId` speaks of: the oldest one made in that chat.
 * `byVoice` is the server's word on whether a spoken "yes" may approve it.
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
  return {
    request,
    byVoice: request.byVoice === true && !permissionNeedsConfirm(request, "once"),
  };
}

/** Nobody can be shown all of it: it can only be declined. */
export const permissionUnreadable = ({
  description,
  hidden,
}: Pick<JocaPermissionRequest, "description" | "hidden">): boolean =>
  hidden === undefined && (description.includes("…") || textoCortado(description));

export function permissionChoices(
  request: Pick<
    JocaPermissionRequest,
    "canAlways" | "chatAlways" | "description" | "hidden" | "onlyDecline"
  >,
  /** What its card hides or cuts is on the screen, whole. */
  shown = false,
): ReadonlyArray<JocaPermissionDecideInput["decision"]> {
  // Nobody says yes to what they have not read.
  if (
    request.onlyDecline === true ||
    permissionUnreadable(request) ||
    (request.hidden !== undefined && !shown)
  ) {
    return ["decline"];
  }
  return [
    "once",
    ...(request.chatAlways === undefined ? [] : (["chat"] as const)),
    ...(request.canAlways ? (["always"] as const) : []),
    "decline",
  ];
}

/** Paying, buying and deleting are never approved with one tap, on any screen. */
export const permissionNeedsConfirm = (
  { capability }: Pick<JocaPermissionRequest, "capability">,
  decision: JocaPermissionDecideInput["decision"],
): boolean =>
  decision !== "decline" &&
  (capability === "pay" || capability === "buy" || capability === "delete");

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

const CONNECTION = "connection:";
const accountTarget = (accountId: string) => `${CONNECTION}${accountId}`;

/** Everything but the accounts, which have a list of their own with every account in it. */
export const permissionsWithoutAccounts = (permissions: ReadonlyArray<JocaPermission>) =>
  permissions.filter(
    ({ capability, target }) => capability !== "access" || !target.startsWith(CONNECTION),
  );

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

export const removePermissionInput = ({
  assistantId,
  capability,
  target,
}: Pick<JocaPermission, "assistantId" | "capability" | "target">): JocaPermissionSetInput => ({
  assistantId,
  capability,
  target,
  effect: "ask",
});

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

/**
 * Only Claude is stopped before each tool; any other provider reads files without asking. Null when
 * there is nothing to say; `provider` is null for the two the app names in its own sentence.
 */
export function jocaAvisoDeLeitura(
  provider: Pick<ServerProvider, "instanceId" | "driver" | "displayName"> | null | undefined,
): { readonly provider: string | null; readonly outOfAssistants?: true } | null {
  if (!provider || provider.driver === "claudeAgent") return null;
  if (!serveParaAssistentes(provider.driver)) {
    return { provider: resolveProviderInstanceDisplayName(provider), outOfAssistants: true };
  }
  const named = provider.driver === "codex" || provider.driver === "antigravity";
  return { provider: named ? null : resolveProviderInstanceDisplayName(provider) };
}

/** Whether a chat answers to an assistant: its own chat, one in its folder, or a bot of one. */
export function jocaChatDeAssistente(
  homes: ReadonlyArray<JocaAssistantHome>,
  chat: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly projectId: ProjectId | null;
    /** Who launched it, when it is a bot. */
    readonly launcher: ScopedThreadRef | null;
  },
): boolean {
  const { environmentId, threadId, projectId, launcher } = chat;
  return homes.some(
    (home) =>
      (home.environmentId === environmentId &&
        (home.mainThreadId === threadId || (projectId !== null && home.projectId === projectId))) ||
      (launcher !== null &&
        home.environmentId === launcher.environmentId &&
        home.mainThreadId === launcher.threadId),
  );
}
