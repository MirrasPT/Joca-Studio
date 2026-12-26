// oxlint-disable effecttsgo/global-timers -- A batch runs in the client, outside an Effect runtime.
import {
  type AuthMcpClientAccess,
  type EnvironmentId,
  type PeerLinkCreateInput,
  type PeerLinkFailureKind,
  type PeerLinkSummary,
  type ServerConfig,
  peerLinkFailureKind,
} from "@t3tools/contracts";
import * as Result from "effect/Result";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { type LinkableMachine, offersLinkedEnvironments } from "./linkRequest.ts";

/** Pairings a batch opens at once, so a fleet is not signed in to all at the same moment. */
const LINK_BATCH_CONCURRENCY = 4;

/**
 * Why a batch cannot link a machine: the client mints each pairing code there
 * with its own session, and sends it only to addresses it already has for it.
 */
export type LinkBatchBlock =
  | "links_unknown"
  | "linked"
  | "not_connected"
  | "no_access"
  | "no_address";

/** Whether the linking environment's own links are known yet. */
export type LinkListState = "loading" | "failed" | "loaded";

export const linkListState = (query: {
  readonly data: unknown;
  readonly error: unknown;
}): LinkListState => (query.data !== null ? "loaded" : query.error !== null ? "failed" : "loading");

export interface LinkBatchCandidate {
  readonly machine: LinkableMachine;
  readonly blocked: LinkBatchBlock | null;
}

/**
 * `writable` holds the machines where this client's session may create pairing codes.
 * Until `links` has loaded, no machine's `linked` is known, and linking one that is
 * already linked would replace its working token, so none is offered.
 */
export const linkBatchCandidates = (
  machines: ReadonlyArray<LinkableMachine>,
  writable: ReadonlySet<EnvironmentId>,
  links: LinkListState,
): ReadonlyArray<LinkBatchCandidate> =>
  machines.map((machine) => ({
    machine,
    blocked:
      links !== "loaded"
        ? "links_unknown"
        : machine.linked
          ? "linked"
          : !machine.connected
            ? "not_connected"
            : !writable.has(machine.environmentId)
              ? "no_access"
              : machine.urls.length === 0
                ? "no_address"
                : null,
  }));

export const linkBatchBlockLabel = (blocked: LinkBatchBlock, resolve: M = mSource): string => {
  switch (blocked) {
    case "links_unknown":
      return resolve(msg("Not known yet whether it is linked"));
    case "linked":
      return resolve(msg("Already linked"));
    case "not_connected":
      return resolve(msg("This app is not connected to it"));
    case "no_access":
      return resolve(msg("Your session there cannot create pairing codes"));
    case "no_address":
      return resolve(msg("No address another machine can reach"));
  }
};

/** Why the link back, from the linked machine to the linking one, is not offered. */
export type LinkBackBlock =
  | "target_links_off"
  | "target_no_access"
  | "source_no_access"
  | "source_no_address";

/**
 * `hidden`: the user would not expect it, so nothing is shown. `blocked`: both machines are
 * the user's own connected environments, so one line says what is in the way.
 */
export type LinkBackOffer =
  | { readonly kind: "offered" }
  | { readonly kind: "blocked"; readonly reason: LinkBackBlock }
  | { readonly kind: "hidden" };

/**
 * Whether linking `source` to `target` can also link `target` back with no pasted code. The
 * reverse is an ordinary link made on the target: the client creates it there and mints its
 * pairing code on the source, each with its own session, at an address it has for the source.
 */
export const linkBackOffer = (input: {
  /** Null for a machine the client has not saved, such as a typed address. */
  readonly target: {
    readonly connected: boolean;
    /** Linked environments is supported and switched on there. */
    readonly offersLinks: boolean;
    /** The client's session there may create links: `access:write`. */
    readonly writable: boolean;
    /** Its own links: null until they are known. */
    readonly links: ReadonlyArray<Pick<PeerLinkSummary, "environmentId" | "status">> | null;
  } | null;
  readonly source: {
    readonly environmentId: EnvironmentId;
    readonly connected: boolean;
    /** The client's session there may create pairing codes: `access:write`. */
    readonly writable: boolean;
    readonly urls: ReadonlyArray<string>;
  };
}): LinkBackOffer => {
  const { target, source } = input;
  if (target === null || !target.connected || !source.connected) return { kind: "hidden" };
  if (!target.offersLinks) return { kind: "blocked", reason: "target_links_off" };
  if (!target.writable) return { kind: "blocked", reason: "target_no_access" };
  // Already linked back: nothing is in the way, so no source blocker either.
  if (
    target.links?.some(
      (link) => link.environmentId === source.environmentId && link.status !== "expired",
    )
  ) {
    return { kind: "hidden" };
  }
  if (!source.writable) return { kind: "blocked", reason: "source_no_access" };
  if (source.urls.length === 0) return { kind: "blocked", reason: "source_no_address" };
  // Unknown: offering it could replace a working token.
  if (target.links === null) return { kind: "hidden" };
  return { kind: "offered" };
};

export const linkBackBlockLabel = (
  blocked: LinkBackBlock,
  names: { readonly source: string; readonly target: string },
  resolve: M = mSource,
): string => {
  switch (blocked) {
    case "target_links_off":
      return resolve(
        msg`${{ target: names.target }} cannot link back: Linked environments is off there.`,
      );
    case "target_no_access":
      return resolve(
        msg`${{ target: names.target }} cannot link back: your session there cannot create links.`,
      );
    case "source_no_access":
      return resolve(
        msg`${{ target: names.target }} cannot link back: your session on ${{ source: names.source }} cannot create pairing codes.`,
      );
    case "source_no_address":
      return resolve(
        msg`${{ target: names.target }} cannot link back: this app has no address for ${{ source: names.source }} it can reach.`,
      );
  }
};

export type LinkBatchFailure = PeerLinkFailureKind | "no_code" | "timed_out";

export type LinkAttemptOutcome =
  | { readonly kind: "linked" }
  | { readonly kind: "failed"; readonly failure: LinkBatchFailure; readonly detail: string | null };

/** `back` is set when the link back was asked for: it never changes how the link itself went. */
export type LinkBatchOutcome =
  | { readonly kind: "linked"; readonly back?: LinkAttemptOutcome }
  | { readonly kind: "failed"; readonly failure: LinkBatchFailure; readonly detail: string | null };

export const linkBatchFailureLabel = (failure: LinkBatchFailure, resolve: M = mSource): string => {
  switch (failure) {
    case "unreachable":
      return resolve(msg("Unreachable"));
    case "code_refused":
      return resolve(msg("Pairing code refused"));
    case "wrong_environment":
      return resolve(msg("Another environment answered"));
    case "no_code":
      return resolve(msg("Could not get a pairing code there"));
    case "timed_out":
      return resolve(msg("Did not answer in time"));
    case "other":
      return resolve(msg("Could not link"));
  }
};

/**
 * Only the linking environment's own error passes its message through:
 * anything else may carry the request, and with it the pairing code.
 */
const linkFailure = (failure: unknown): LinkAttemptOutcome & { readonly kind: "failed" } => {
  if (
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    failure._tag === "PeerLinkError" &&
    "reason" in failure &&
    "message" in failure &&
    typeof failure.message === "string"
  ) {
    const error = failure as unknown as Parameters<typeof peerLinkFailureKind>[0];
    return { kind: "failed", failure: peerLinkFailureKind(error), detail: failure.message };
  }
  return { kind: "failed", failure: "other", detail: null };
};

type BatchMachine = Pick<LinkableMachine, "environmentId" | "label" | "urls" | "expiredAccess">;

// JOCA: PEER-AUTO — the call it gives up on may still finish; the next list shows it then.
const withTimeout = (
  outcome: Promise<LinkBatchOutcome>,
  timeoutMs: number | undefined,
): Promise<LinkBatchOutcome> => {
  if (timeoutMs === undefined) return outcome;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<LinkBatchOutcome>((resolve) => {
    timer = setTimeout(
      () => resolve({ kind: "failed", failure: "timed_out", detail: null }),
      timeoutMs,
    );
  });
  return Promise.race([outcome, timedOut]).finally(() => clearTimeout(timer));
};

type MintPairingCode = (
  environmentId: EnvironmentId,
  access: AuthMcpClientAccess,
) => Promise<Result.Result<string, unknown>>;

/**
 * One link to `machine`: a one-use code minted there with the client's session, handed to
 * `link` with the addresses the client has for it. The code stays in this call.
 */
export async function linkWithMintedCode(input: {
  readonly machine: BatchMachine;
  readonly access: AuthMcpClientAccess;
  readonly mint: MintPairingCode;
  readonly link: (input: PeerLinkCreateInput) => Promise<Result.Result<unknown, unknown>>;
  /** JOCA: PEER-AUTO. Linked without the user picking the machine. */
  readonly automatic?: boolean;
}): Promise<LinkAttemptOutcome> {
  const { machine } = input;
  const [url, ...alternateUrls] = machine.urls;
  if (url === undefined) return { kind: "failed", failure: "unreachable", detail: null };
  try {
    const minted = await input.mint(machine.environmentId, input.access);
    if (Result.isFailure(minted)) return { kind: "failed", failure: "no_code", detail: null };
    const linked = await input.link({
      url,
      ...(alternateUrls.length > 0 ? { alternateUrls } : {}),
      expectedEnvironmentId: machine.environmentId,
      expectedLabel: machine.label,
      pairingCode: minted.success,
      access: input.access,
      ...(input.automatic === true ? { automatic: true } : {}),
    });
    return Result.isSuccess(linked) ? { kind: "linked" } : linkFailure(linked.failure);
  } catch {
    return { kind: "failed", failure: "other", detail: null };
  }
}

/**
 * Links each machine as a single link is made: a one-use code minted on that
 * machine with the client's session there, then handed to the linking
 * environment with the addresses the client has for it. A failure stops only
 * its own machine. Codes stay in this call and are never reported.
 */
export async function runLinkBatch(input: {
  readonly machines: ReadonlyArray<BatchMachine>;
  readonly access: AuthMcpClientAccess;
  readonly mint: MintPairingCode;
  readonly link: (input: PeerLinkCreateInput) => Promise<Result.Result<unknown, unknown>>;
  /** JOCA: PEER-AUTO. Linked without the user picking the machine. */
  readonly automatic?: boolean;
  /** JOCA: PEER-AUTO. A machine not linked within this long fails as `timed_out`. */
  readonly timeoutMs?: number;
  /**
   * Also links each of `targets` back to `source` once its own link is made. `link` creates
   * the link on that machine. A failure here is reported beside the link it follows.
   */
  readonly back?: {
    readonly source: BatchMachine;
    readonly targets: ReadonlySet<EnvironmentId>;
    readonly link: (
      environmentId: EnvironmentId,
      input: PeerLinkCreateInput,
    ) => Promise<Result.Result<unknown, unknown>>;
  };
  /** Called once, at the end: listing probes every linked machine, so `link` must not refresh. */
  readonly refreshLinks: () => void;
  readonly onOutcome?: (environmentId: EnvironmentId, outcome: LinkBatchOutcome) => void;
}): Promise<ReadonlyMap<EnvironmentId, LinkBatchOutcome>> {
  const outcomes = new Map<EnvironmentId, LinkBatchOutcome>();
  const { access, mint, back } = input;
  const linkOne = async (machine: BatchMachine): Promise<LinkBatchOutcome> => {
    const automatic = input.automatic === true;
    // JOCA: PEER-AUTO — on its own, an expired link is renewed with the access it had.
    const machineAccess = (automatic ? machine.expiredAccess : undefined) ?? access;
    const outcome = await linkWithMintedCode({
      machine,
      access: machineAccess,
      mint,
      link: input.link,
      automatic,
    });
    if (outcome.kind !== "linked" || !back?.targets.has(machine.environmentId)) return outcome;
    return {
      kind: "linked",
      back: await linkWithMintedCode({
        machine: back.source,
        access,
        mint,
        link: (create) => back.link(machine.environmentId, create),
      }),
    };
  };
  const queue = [...input.machines];
  const worker = async () => {
    for (let machine = queue.shift(); machine !== undefined; machine = queue.shift()) {
      const outcome = await withTimeout(linkOne(machine), input.timeoutMs).catch(
        (): LinkBatchOutcome => ({
          kind: "failed",
          failure: "other",
          detail: null,
        }),
      );
      outcomes.set(machine.environmentId, outcome);
      input.onOutcome?.(machine.environmentId, outcome);
    }
  };
  await Promise.all(Array.from({ length: LINK_BATCH_CONCURRENCY }, worker));
  if ([...outcomes.values()].some((outcome) => outcome.kind === "linked")) input.refreshLinks();
  return outcomes;
}

/** How a batch went, and the machines a retry would run again. */
export const linkBatchSummary = (outcomes: ReadonlyMap<EnvironmentId, LinkBatchOutcome>) => {
  const failed = [...outcomes].flatMap(([environmentId, outcome]) =>
    outcome.kind === "failed" ? [environmentId] : [],
  );
  return { linked: outcomes.size - failed.length, failed };
};

// JOCA: PEER-AUTO
/**
 * The owner's choice (2026-11-23): work started over an automatic link runs like their own
 * threads, without approvals, so chats on every machine can drive each other.
 */
export const AUTO_LINK_ACCESS: AuthMcpClientAccess = "full-access";
export const AUTO_LINK_TIMEOUT_MS = 30_000;

/** Whether clients may link an environment on their own, from it or to it. */
export const acceptsAutoLink = (
  config: Pick<ServerConfig, "environment" | "settings"> | null | undefined,
): boolean => offersLinkedEnvironments(config) && config?.settings.peerAutoLinkEnabled === true;

/** The last automatic attempt at a machine, and what it saw. */
export interface AutoLinkAttempt {
  readonly situation: string;
  readonly linked: boolean;
  /** What the last failure said, so the same one is reported once. */
  readonly failure: string | null;
  readonly failures: number;
  /** Once it left this client and came back, it is tried again from this time on. */
  readonly retryAt: number;
  readonly away: boolean;
}

const AUTO_LINK_BACKOFF_MS = 60_000;
const AUTO_LINK_MAX_BACKOFF_MS = 3_600_000;

const autoLinkSituation = (machine: Pick<LinkableMachine, "urls">) => machine.urls.join(" ");

/** Each failure in a row doubles the wait before a reconnect tries again, up to an hour. */
export const autoLinkAttempt = (
  machine: Pick<LinkableMachine, "urls">,
  outcome: LinkBatchOutcome,
  previous: AutoLinkAttempt | undefined,
  now: number,
): AutoLinkAttempt => {
  const failure = outcome.kind === "failed" ? `${outcome.failure}: ${outcome.detail ?? ""}` : null;
  const failures = failure === null ? 0 : (previous?.failures ?? 0) + 1;
  return {
    situation: autoLinkSituation(machine),
    linked: outcome.kind === "linked",
    failure,
    failures,
    retryAt:
      now +
      Math.min(AUTO_LINK_BACKOFF_MS * 2 ** Math.max(failures - 1, 0), AUTO_LINK_MAX_BACKOFF_MS),
    away: false,
  };
};

/** Whether `next` fails differently from the attempt before it, and so is worth reporting. */
export const autoLinkFailureIsNew = (
  previous: AutoLinkAttempt | undefined,
  next: AutoLinkAttempt,
): boolean => next.failure !== null && next.failure !== previous?.failure;

/**
 * What to link on its own from one environment, skipping machines forgotten by hand there.
 * An attempt is repeated when the machine's addresses change, or when it comes back after
 * leaving this client once its back-off has passed; one that shows up linked is forgotten.
 */
export function nextAutoLink(input: {
  readonly candidates: ReadonlyArray<LinkBatchCandidate>;
  readonly declined: ReadonlyArray<string>;
  readonly accepting: ReadonlySet<EnvironmentId>;
  readonly attempts: ReadonlyMap<EnvironmentId, AutoLinkAttempt>;
  readonly now: number;
}): {
  readonly machines: ReadonlyArray<LinkableMachine>;
  readonly attempts: ReadonlyMap<EnvironmentId, AutoLinkAttempt>;
} {
  const attempts = new Map(
    input.candidates.flatMap(({ machine, blocked }) => {
      const attempt = input.attempts.get(machine.environmentId);
      if (attempt === undefined || blocked === "linked") return [];
      if (blocked !== "not_connected") return [[machine.environmentId, attempt] as const];
      return attempt.linked ? [] : [[machine.environmentId, { ...attempt, away: true }] as const];
    }),
  );
  const due = (machine: LinkableMachine) => {
    const attempt = attempts.get(machine.environmentId);
    return (
      attempt === undefined ||
      attempt.situation !== autoLinkSituation(machine) ||
      (attempt.away && input.now >= attempt.retryAt)
    );
  };
  const machines = input.candidates.flatMap(({ machine, blocked }) =>
    blocked === null &&
    !input.declined.includes(machine.environmentId) &&
    input.accepting.has(machine.environmentId) &&
    due(machine)
      ? [machine]
      : [],
  );
  return { machines, attempts };
}
