// JOCA: MEM — memória do assistente JOCA: dois ficheiros com teto, a fila de aprovação e a última revisão.
import * as Schema from "effect/Schema";

import {
  AssistantId,
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";

export const JOCA_MEMORY_DELIMITER = "\n§\n";

export const JocaMemoryTarget = Schema.Literals(["owner", "notes"]);
export type JocaMemoryTarget = typeof JocaMemoryTarget.Type;

export const JocaMemoryScope = Schema.Union([
  Schema.Struct({ type: Schema.Literal("global") }),
  Schema.Struct({ type: Schema.Literal("project"), projectId: ProjectId }),
  Schema.Struct({ type: Schema.Literal("assistant"), assistantId: AssistantId }),
]);
export type JocaMemoryScope = typeof JocaMemoryScope.Type;

export const JocaMemoryReadInput = Schema.Struct({ scope: Schema.optional(JocaMemoryScope) });
export type JocaMemoryReadInput = typeof JocaMemoryReadInput.Type;

export const JOCA_MEMORY_LIMITS = { owner: 2200, notes: 2200 } as const;

export const JocaMemoryThreat = Schema.Literals([
  "hidden-instruction",
  "secret",
  "exfiltration",
  "invisible-characters",
]);
export type JocaMemoryThreat = typeof JocaMemoryThreat.Type;

export const JocaMemoryOperation = Schema.Struct({
  action: Schema.Literals(["add", "patch", "remove"]),
  content: Schema.optional(Schema.String.check(Schema.isMaxLength(2200))),
  oldText: Schema.optional(Schema.String.check(Schema.isMaxLength(2200))),
});
export type JocaMemoryOperation = typeof JocaMemoryOperation.Type;

/**
 * For an entry the change takes out that is marked as a password. False: it is destroyed everywhere,
 * on the other machines too. True: the person says that it is none, and it stays in the versions.
 * Without it, as clients that never ask send it, the text waits for the person to say.
 */
const keepVersions = Schema.optional(Schema.Boolean);

export const JocaMemoryApplyInput = Schema.Struct({
  target: JocaMemoryTarget.annotate({
    description:
      "owner: who the owner is, preferences, people. notes: environment, conventions, lessons.",
  }),
  operations: Schema.Array(JocaMemoryOperation).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10),
  ),
  keepVersions,
});
export type JocaMemoryApplyInput = typeof JocaMemoryApplyInput.Type;

export const JocaMemoryScopedApplyInput = Schema.Struct({
  scope: JocaMemoryScope,
  operations: JocaMemoryApplyInput.fields.operations,
  keepVersions,
});
export type JocaMemoryScopedApplyInput = typeof JocaMemoryScopedApplyInput.Type;

export const JocaMemoryEntry = Schema.Struct({
  text: Schema.String,
  blocked: Schema.NullOr(JocaMemoryThreat),
  /** A password or key is written in it, as far as the app can tell: `keepVersions` is about these. */
  secret: Schema.optional(Schema.Boolean),
});
export type JocaMemoryEntry = typeof JocaMemoryEntry.Type;

export const JocaMemoryFile = Schema.Struct({
  /** For clients from before scopes: `owner` for the global memory, `notes` for the others. */
  target: JocaMemoryTarget,
  scope: Schema.optional(JocaMemoryScope),
  entries: Schema.Array(JocaMemoryEntry),
  used: NonNegativeInt,
  limit: NonNegativeInt,
  /** It is also written in a folder of the person's. */
  inFolder: Schema.optional(Schema.Boolean),
});
export type JocaMemoryFile = typeof JocaMemoryFile.Type;

export const JocaMemoryPending = Schema.Struct({
  id: TrimmedNonEmptyString,
  target: JocaMemoryTarget,
  scope: Schema.optional(JocaMemoryScope),
  /** `add` comes only from bots, routines and other machines, and never without a `scope` in the read. */
  action: Schema.Literals(["add", "patch", "remove"]),
  /** The whole entry as it was when the change was proposed; "" for `add`. */
  entry: Schema.String,
  oldText: Schema.String,
  content: Schema.optional(Schema.String),
  evidence: Schema.String,
  createdAt: IsoDateTime,
});
export type JocaMemoryPending = typeof JocaMemoryPending.Type;

export const JocaMemoryReview = Schema.Struct({
  at: IsoDateTime,
  outcome: Schema.Literals(["saved", "nothing", "failed"]),
  added: NonNegativeInt,
  queued: NonNegativeInt,
  detail: Schema.optional(Schema.String),
});
export type JocaMemoryReview = typeof JocaMemoryReview.Type;

export const JocaMemorySnapshot = Schema.Struct({
  /** The file of the scope asked for; without a scope, owner then notes. */
  files: Schema.Array(JocaMemoryFile),
  pending: Schema.Array(JocaMemoryPending),
  review: Schema.NullOr(JocaMemoryReview),
  /** How many of the oldest left a full queue since the person last decided one. */
  dropped: Schema.optional(NonNegativeInt),
  /** Facts from the person's machines that did not fit together, newest first. */
  left: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String }))),
  /** How many of the facts left out look like a password and wait for the person to say. */
  toAnswer: Schema.optional(NonNegativeInt),
  /** The start of facts from other machines longer than a memory: they stayed there. */
  tooLong: Schema.optional(Schema.Array(Schema.String)),
  /** Files that exist and cannot be read: nothing they depend on is saved until they can. */
  unreadable: Schema.optional(Schema.Array(Schema.String)),
  /** This project is not on the other machines, or not in a way they can tell it is the same. */
  staysHere: Schema.optional(Schema.Boolean),
});
export type JocaMemorySnapshot = typeof JocaMemorySnapshot.Type;

export const JocaMemoryDecideInput = Schema.Struct({
  scope: Schema.optional(JocaMemoryScope),
  id: TrimmedNonEmptyString,
  approve: Schema.Boolean,
});
export type JocaMemoryDecideInput = typeof JocaMemoryDecideInput.Type;

export class JocaMemoryError extends Schema.TaggedError<JocaMemoryError>()("JocaMemoryError", {
  reason: Schema.Literals(["invalid", "full", "threat", "conflict", "io"]),
  detail: Schema.String,
  target: Schema.optional(JocaMemoryTarget),
  entries: Schema.optional(Schema.Array(Schema.String)),
  needed: Schema.optional(NonNegativeInt),
}) {
  /** Without `entries`: the server's log keeps the message of every error. */
  override get message(): string {
    return this.reason === "full"
      ? `${this.detail} Free at least ${this.needed ?? 0} characters by removing or shortening entries in the same batch.`
      : this.detail;
  }
}

/** What one action did to a memory: enough to put it back. */
export const JocaMemoryChange = Schema.Struct({
  scope: JocaMemoryScope,
  added: Schema.Array(Schema.String),
  removed: Schema.Array(Schema.String),
  /** The same fact in other words. */
  edited: Schema.optional(Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String }))),
});
export type JocaMemoryChange = typeof JocaMemoryChange.Type;

/** On the line a chat shows after something was saved. */
export const JocaMemoryNotice = Schema.Struct({
  changes: Schema.Array(JocaMemoryChange),
  undone: Schema.Boolean,
  /** What undoing could not put back. */
  notRestored: Schema.optional(Schema.Array(Schema.String)),
  /** The memories where a change waits for the person's yes. */
  waiting: Schema.optional(Schema.Array(JocaMemoryScope)),
});
export type JocaMemoryNotice = typeof JocaMemoryNotice.Type;

export const JocaMemoryUndoInput = Schema.Struct({
  threadId: ThreadId,
  itemId: TurnItemId,
});
export type JocaMemoryUndoInput = typeof JocaMemoryUndoInput.Type;

export const JocaMemoryWaitingResult = Schema.Struct({
  waiting: Schema.Array(
    Schema.Struct({
      scope: JocaMemoryScope,
      count: NonNegativeInt,
      /** How many of `count` are not changes but texts that look like a password. */
      toAnswer: Schema.optional(NonNegativeInt),
    }),
  ),
});
export type JocaMemoryWaitingResult = typeof JocaMemoryWaitingResult.Type;

export const JocaMemoryScopeInput = Schema.Struct({ scope: JocaMemoryScope });
export type JocaMemoryScopeInput = typeof JocaMemoryScopeInput.Type;

export const JocaMemoryVersion = Schema.Struct({
  id: TrimmedNonEmptyString,
  updatedAt: IsoDateTime,
  entries: Schema.Array(Schema.String),
  /** Why one fact left the memory, when it was not another machine or the person here. */
  reason: Schema.optional(Schema.Literal("gone-from-file")),
  /** Shown covered: it looks like a password and the person has not said what it is. */
  secret: Schema.optional(Schema.Boolean),
});
export type JocaMemoryVersion = typeof JocaMemoryVersion.Type;

export const JocaMemoryHistory = Schema.Struct({
  /** What this memory held before each change here, newest first. */
  previous: Schema.Array(JocaMemoryVersion),
  /** One fact each: changed on two machines at once, refused for lack of room, or `reason`. */
  replaced: Schema.Array(JocaMemoryVersion),
});
export type JocaMemoryHistory = typeof JocaMemoryHistory.Type;

export const JocaMemoryRestoreInput = Schema.Struct({
  scope: JocaMemoryScope,
  versionId: TrimmedNonEmptyString,
});
export type JocaMemoryRestoreInput = typeof JocaMemoryRestoreInput.Type;

/**
 * Names the same memory on every machine: `global`, `assistant:<id>` or `repo:<repository>`, since a
 * project has another id on each.
 */
const JocaMemorySyncKey = TrimmedNonEmptyString.check(Schema.isMaxLength(500));

/** One fact, with what is needed to tell which of two machines' versions is later. */
export const JocaMemoryFact = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** How many times it changed. */
  n: NonNegativeInt,
  at: IsoDateTime,
  /** When it was first written: the order it is shown in. */
  since: IsoDateTime,
  version: TrimmedNonEmptyString,
  /** The versions this one came after, newest first. */
  seen: Schema.Array(Schema.String),
  /** Null once deleted. */
  text: Schema.NullOr(Schema.String),
  /** It did not fit and waits for the person. */
  out: Schema.Boolean,
});
export type JocaMemoryFact = typeof JocaMemoryFact.Type;

/** A text that lost its place and can be brought back; "" once the person deleted it for good. */
export const JocaMemoryAside = Schema.Struct({
  id: TrimmedNonEmptyString,
  at: IsoDateTime,
  text: Schema.String,
});
export type JocaMemoryAside = typeof JocaMemoryAside.Type;

export const JocaMemoryState = Schema.Struct({
  facts: Schema.Array(JocaMemoryFact),
  aside: Schema.Array(JocaMemoryAside),
});
export type JocaMemoryState = typeof JocaMemoryState.Type;

export const JocaMemorySyncCopy = Schema.Struct({
  key: JocaMemorySyncKey,
  ...JocaMemoryState.fields,
});
export type JocaMemorySyncCopy = typeof JocaMemorySyncCopy.Type;

export const JocaMemorySyncReadInput = Schema.Struct({
  /** Without keys, only the heads. */
  keys: Schema.optional(Schema.Array(JocaMemorySyncKey)),
});
export type JocaMemorySyncReadInput = typeof JocaMemorySyncReadInput.Type;

export const JocaMemorySyncReadResult = Schema.Struct({
  /** Every memory this machine can hold; `id` names all it holds, "" for the ones it never wrote. */
  heads: Schema.Array(Schema.Struct({ key: JocaMemorySyncKey, id: Schema.String })),
  copies: Schema.Array(JocaMemorySyncCopy),
});
export type JocaMemorySyncReadResult = typeof JocaMemorySyncReadResult.Type;

export const JocaMemorySyncWriteInput = Schema.Struct({
  copies: Schema.Array(JocaMemorySyncCopy).check(Schema.isMaxLength(50)),
});
export type JocaMemorySyncWriteInput = typeof JocaMemorySyncWriteInput.Type;

export const JocaMemorySyncWriteResult = Schema.Struct({
  /** Keys whose memory this machine could not take. */
  refused: Schema.Array(Schema.String),
});
export type JocaMemorySyncWriteResult = typeof JocaMemorySyncWriteResult.Type;

export const JocaMemoryFolderMode = Schema.Literals(["read", "write"]);
export type JocaMemoryFolderMode = typeof JocaMemoryFolderMode.Type;

export const JocaMemoryFolder = Schema.Struct({
  path: Schema.String,
  mode: JocaMemoryFolderMode,
  /**
   * Anything but `ok` leaves the folder's file alone and the memory as it is in the app.
   * `too-long`: what the person wrote there and the memory do not fit together. `empty`: the file
   * was emptied or deleted, which may be the person or their cloud program.
   */
  state: Schema.Literals(["ok", "missing", "too-long", "empty", "no-answer", "unreadable"]),
  /** Both versions, while they are apart. */
  apart: Schema.optional(Schema.Struct({ app: Schema.String, file: Schema.String })),
  /** Facts that are no longer in the file: out of this machine's memory until the person says. */
  gone: Schema.optional(Schema.Array(JocaMemoryAside)),
  /** The file the agents start from; null when the folder has none they know. */
  index: Schema.NullOr(Schema.String),
  /** The one file the app writes in the folder. */
  file: Schema.String,
});
export type JocaMemoryFolder = typeof JocaMemoryFolder.Type;

export const JocaMemoryFolderResult = Schema.Struct({ folder: Schema.NullOr(JocaMemoryFolder) });
export type JocaMemoryFolderResult = typeof JocaMemoryFolderResult.Type;

export const JocaMemoryFolderSetInput = Schema.Struct({
  folder: Schema.NullOr(
    Schema.Struct({
      path: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
      mode: JocaMemoryFolderMode,
    }),
  ),
});
export type JocaMemoryFolderSetInput = typeof JocaMemoryFolderSetInput.Type;

/** For a file that was emptied: write the memory there again, or empty the memory too. */
export const JocaMemoryFolderSettleInput = Schema.Struct({
  keep: Schema.Literals(["app", "file"]),
});
export type JocaMemoryFolderSettleInput = typeof JocaMemoryFolderSettleInput.Type;

export const JocaMemoryDropLeftInput = Schema.Struct({
  scope: JocaMemoryScope,
  id: TrimmedNonEmptyString,
  /** The others to delete with it: only what the person was shown. */
  others: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type JocaMemoryDropLeftInput = typeof JocaMemoryDropLeftInput.Type;
