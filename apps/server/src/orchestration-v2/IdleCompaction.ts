import {
  idleCompactionOf,
  isListedThreadLineage,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { COMPACTION_SUGGESTION_MIN_TOKENS } from "@t3tools/shared/claudeCompaction";
import { derivePendingBackgroundWork } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";

// JOCA: PERFIL
import { eThreadDoJoca } from "../joca/assistente/perfil.ts";

// Claude Code's idleCompaction defaults to 200K and won't go below 100K. Below
// that a cold re-read is cheap, so compacting mostly loses context for little
// saving.
const MIN_CONTEXT_TOKENS = COMPACTION_SUGGESTION_MIN_TOKENS;
// Start this long before the cache expires: enough for the session to resume
// and send the save while the cache is still warm.
// JOCA: C-IDLE — 3 min (era 2); grava antes de compactar e o turno do save renova a cache.
const LEAD_MS = 3 * 60_000;
export const IDLE_SAVE_TEXT = "/save --auto";
export const IDLE_SAVE_MESSAGE_PREFIX = "idle-save:";

export type IdleCompactionRecords = Pick<
  OrchestrationV2ThreadProjection,
  | "thread"
  | "runs"
  | "messages"
  | "providerThreads"
  | "providerTurns"
  | "runtimeRequests"
  | "turnItems"
  | "contextTransfers"
>;

type Run = OrchestrationV2ThreadProjection["runs"][number];
type Message = OrchestrationV2ThreadProjection["messages"][number];

// JOCA: C-IDLE
/** The save or the compaction the app sends on its own: it does not notify, nobody asked for it. */
export function isAutomaticIdleMessage(
  message: Pick<
    Message,
    "id" | "role" | "text" | "attachments" | "createdBy" | "creationSource" | "idleCompaction"
  >,
): boolean {
  return (
    idleCompactionOf(message) !== undefined ||
    (message.idleCompaction !== undefined &&
      String(message.id).startsWith(IDLE_SAVE_MESSAGE_PREFIX))
  );
}

/** The last automatic save that finished. One that failed or was stopped saved nothing. */
export const lastSavedRun = (runs: ReadonlyArray<Run>): Run | undefined =>
  runs
    .filter(
      (run) =>
        run.status === "completed" &&
        String(run.userMessageId).startsWith(IDLE_SAVE_MESSAGE_PREFIX),
    )
    .toSorted((left, right) => right.ordinal - left.ordinal)[0];

/**
 * A request from a person or another agent, or what a bot or a task handed back. Any other notice,
 * a routine firing or a message the app sends on its own is not work by itself.
 */
export const isWorkRequest = (
  message: Pick<
    Message,
    "createdBy" | "creationSource" | "delegatedCompletion" | "notification" | "scheduledTaskId"
  >,
): boolean => {
  if (message.delegatedCompletion !== undefined) return true;
  const source = message.notification?.source;
  if (source !== undefined) {
    return source.kind === "system" && source.launchedThreadId !== undefined;
  }
  return (
    message.scheduledTaskId === undefined &&
    (message.createdBy === "user" || message.creationSource === "mcp")
  );
};

/**
 * When an idle Claude thread should compact, or null when it should not. The
 * window ends when the prompt cache of Claude's last request expires (1h on
 * subscriptions, 5m on API keys); compacting after that pays a full uncached
 * read.
 */
export function idleCompactionWindow(
  {
    thread,
    runs,
    messages,
    providerThreads,
    providerTurns,
    runtimeRequests,
    turnItems,
    contextTransfers,
  }: IdleCompactionRecords,
  nowMs: number,
): {
  readonly runId: (typeof runs)[number]["id"];
  readonly startMs: number;
  readonly endMs: number;
  readonly action: "save" | "compact"; // JOCA: C-IDLE
} | null {
  if (thread.deletedAt !== null || thread.archivedAt !== null) return null;
  if (thread.settledAt !== null || thread.settledOverride === "settled") return null;
  if (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
    return null;
  if (!isListedThreadLineage(thread.lineage)) return null;
  // A removed or steered queued message leaves a cancelled run that never started.
  const latestRun = runs
    .filter((run) => run.status !== "cancelled" || run.startedAt !== null)
    .reduce<(typeof runs)[number] | null>(
      (latest, run) => (latest === null || run.ordinal > latest.ordinal ? run : latest),
      null,
    );
  if (latestRun?.status !== "completed" || latestRun.completedAt === null) return null;
  const message = messages.find((candidate) => candidate.id === latestRun.userMessageId);
  // Never compact a compaction, so one idle spell compacts at most once.
  if (message === undefined || message.text.trim().toLowerCase() === "/compact") return null;
  if (
    runtimeRequests.some((request) => request.status === "pending") ||
    // A pending merge-back belongs to the user's next message.
    contextTransfers.some(
      (transfer) =>
        transfer.type === "merge_back" &&
        transfer.targetThreadId === thread.id &&
        transfer.status === "pending",
    ) ||
    // Background work reports into the next turn; compaction would swallow it. A delegated
    // child's result arrives later as its own message, so it does not count.
    derivePendingBackgroundWork({
      latestRun,
      runs,
      providerThreads,
      turnItems: turnItems.filter(
        (item) => item.type !== "subagent" || item.origin !== "app_owned",
      ),
      activeProviderThreadId: thread.activeProviderThreadId,
    }).length > 0
  )
    return null;
  const providerThread = providerThreads.find(
    (candidate) => candidate.id === thread.activeProviderThreadId,
  );
  // The thread's current selection receives the /compact, so it must still be this Claude session.
  if (
    providerThread?.driver !== "claudeAgent" ||
    providerThread.id !== latestRun.providerThreadId ||
    providerThread.providerInstanceId !== thread.providerInstanceId ||
    latestRun.providerInstanceId !== thread.providerInstanceId ||
    // The prompt cache is per model, so compacting on a newly selected model reads cold.
    latestRun.modelSelection.model !== thread.modelSelection.model
  )
    return null;
  const usages = providerTurns
    .filter((turn) => turn.providerThreadId === providerThread.id && turn.tokenUsage !== undefined)
    .map((turn) => turn.tokenUsage!)
    .toSorted((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  if ((usages[0]?.usedTokens ?? 0) < MIN_CONTEXT_TOKENS) return null;
  // A request served fully from cache creates no cache entry and reports no
  // TTL, but it still refreshes the cache. Treat it as unknown and skip.
  const expiresAt = usages[0]?.promptCacheExpiresAt;
  const endMs = expiresAt === undefined ? Number.NaN : Date.parse(expiresAt);
  // JOCA: C-IDLE — o save automático acabou de renovar a cache: compacta já.
  if (String(message.id).startsWith(IDLE_SAVE_MESSAGE_PREFIX))
    return { runId: latestRun.id, startMs: nowMs, endMs: nowMs, action: "compact" };
  if (!Number.isFinite(endMs) || nowMs >= endMs) return null;
  return {
    runId: latestRun.id,
    startMs: endMs - LEAD_MS,
    endMs,
    // JOCA: PERFIL — the JOCA chat cannot run the Brain's `/save` (its commands are off the profile).
    action: eThreadDoJoca(thread.id) ? "compact" : "save",
  };
}
