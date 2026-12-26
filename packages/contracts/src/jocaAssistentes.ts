import * as Schema from "effect/Schema";

import {
  AssistantId,
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { JocaProactivity } from "./jocaDefinicoes.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ReadAloudSettings } from "./readAloud.ts";

export const JocaAssistantName = TrimmedNonEmptyString.check(Schema.isMaxLength(60));
export type JocaAssistantName = typeof JocaAssistantName.Type;

/** Null where it is used: the first letter of the name. */
export const JocaAssistantImage = Schema.Union([
  /** `revision` names the file inside the assistant's folder and changes with its contents. */
  Schema.Struct({ kind: Schema.Literal("file"), revision: TrimmedNonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("icon"), name: TrimmedNonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("builtin"), name: Schema.Literal("eye") }),
]);
export type JocaAssistantImage = typeof JocaAssistantImage.Type;

/** Speed and the rest of the read-aloud settings stay the person's. */
export const JocaAssistantVoice = Schema.Struct({
  provider: ReadAloudSettings.fields.provider,
  environmentId: ReadAloudSettings.fields.environmentId,
  model: ReadAloudSettings.fields.model,
  voice: ReadAloudSettings.fields.voice,
  language: ReadAloudSettings.fields.language,
});
export type JocaAssistantVoice = typeof JocaAssistantVoice.Type;

export const JocaAssistant = Schema.Struct({
  id: AssistantId,
  /** The machine it lives on, filled in when read. */
  environmentId: EnvironmentId,
  name: Schema.String,
  state: Schema.Literals(["creating", "ready", "deleting"]),
  origin: Schema.Literals(["created", "legacy", "restored"]),
  projectId: Schema.NullOr(ProjectId),
  mainThreadId: Schema.NullOr(ThreadId),
  image: Schema.NullOr(JocaAssistantImage),
  voice: Schema.NullOr(JocaAssistantVoice),
  modelSelection: Schema.NullOr(ModelSelection),
  proactivity: Schema.NullOr(JocaProactivity),
  /**
   * Stopped here because it moved: `left` to `machine`, or `arrived` from it and not turned on yet.
   * It takes no messages and runs nothing.
   */
  moved: Schema.optionalKey(
    Schema.Struct({
      kind: Schema.Literals(["left", "arrived"]),
      machine: Schema.String,
      /** It left, and nothing says `machine` has it. */
      unconfirmed: Schema.optionalKey(Schema.Literal(true)),
      /** The note of the move does not read: `machine` is empty. */
      unreadable: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
  revision: PositiveInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type JocaAssistant = typeof JocaAssistant.Type;

export const JocaAssistantImportChecks = Schema.Struct({
  messages: NonNegativeInt,
  memories: NonNegativeInt,
  routines: NonNegativeInt,
});
export type JocaAssistantImportChecks = typeof JocaAssistantImportChecks.Type;

export const JocaAssistantImportStatus = Schema.Struct({
  assistantId: AssistantId,
  step: Schema.Literals([
    "backup",
    "identity",
    "memory",
    "permissions",
    "routines",
    "settings",
    "verify",
    "done",
  ]),
  checks: Schema.NullOr(JocaAssistantImportChecks),
  error: Schema.NullOr(Schema.String),
  /** What there was before the import, on that machine's disk. */
  copyFolder: Schema.optional(Schema.String),
  /**
   * Things it knew that its memory no longer has, once the memory had come in: the person deleted
   * them, or they were lost. Only the person can tell, so they come back only when asked.
   */
  missingMemories: Schema.optional(Schema.Array(Schema.String)),
  /** How the person can end it as it is: with what came in, or without the assistant. */
  canEnd: Schema.optional(Schema.Literals(["accept", "leave"])),
});
export type JocaAssistantImportStatus = typeof JocaAssistantImportStatus.Type;

export const JocaAssistantImportRetryResult = Schema.Struct({
  import: Schema.NullOr(JocaAssistantImportStatus),
});
export type JocaAssistantImportRetryResult = typeof JocaAssistantImportRetryResult.Type;

export const JocaAssistantImportEndInput = Schema.Struct({
  /**
   * `bring`: puts `missingMemories` back. `accept`: what came in is enough, and it is never checked
   * again. `leave`: goes on without an assistant whose folder is gone. None of them deletes anything.
   */
  decision: Schema.Literals(["bring", "accept", "leave"]),
});
export type JocaAssistantImportEndInput = typeof JocaAssistantImportEndInput.Type;

/** The database as it was before an update an older version cannot open. */
export const JocaDatabaseCopy = Schema.Struct({
  file: Schema.String,
  /** The file it takes the place of, to go back. */
  database: Schema.String,
  savedAt: IsoDateTime,
  deleteAfter: IsoDateTime,
});
export type JocaDatabaseCopy = typeof JocaDatabaseCopy.Type;

/** To another computer: the routines stop here before anything leaves. */
export const JocaAssistantLeaveInput = Schema.Struct({
  assistantId: AssistantId,
  /** The other machine's name, to say where it went. */
  toMachine: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  /** And which one it is, to stop it there before turning it on here again. */
  toEnvironmentId: Schema.optionalKey(EnvironmentId),
});
export type JocaAssistantLeaveInput = typeof JocaAssistantLeaveInput.Type;

/** What the other machine takes. Opaque to the client, which only carries it across. */
export const JocaAssistantPackage = Schema.String.check(Schema.isMaxLength(60_000_000));

export const JocaAssistantLeaveResult = Schema.Struct({ package: JocaAssistantPackage });
export type JocaAssistantLeaveResult = typeof JocaAssistantLeaveResult.Type;

export const JocaAssistantReceiveInput = Schema.Struct({ package: JocaAssistantPackage });
export type JocaAssistantReceiveInput = typeof JocaAssistantReceiveInput.Type;

/** What couldn't be read where it left and stayed behind: that many messages, or the whole chat. */
export const JocaAssistantLeftOut = Schema.Union([Schema.Int, Schema.Literal("chat")]);
export type JocaAssistantLeftOut = typeof JocaAssistantLeftOut.Type;

export const JocaAssistantReceiveResult = Schema.Struct({
  assistantId: AssistantId,
  leftOut: Schema.optionalKey(JocaAssistantLeftOut),
});
export type JocaAssistantReceiveResult = typeof JocaAssistantReceiveResult.Type;

export const JocaAssistantMoveInput = Schema.Struct({ assistantId: AssistantId });
export type JocaAssistantMoveInput = typeof JocaAssistantMoveInput.Type;

/** Where it went (`left`) or came from (`arrived`), with routines that wait to be turned on. */
export const JocaAssistantMove = Schema.Struct({
  kind: Schema.Literals(["left", "arrived"]),
  machine: Schema.String,
  /** The other machine. Missing in moves made before it was kept. */
  environmentId: Schema.optionalKey(EnvironmentId),
  at: IsoDateTime,
  routines: NonNegativeInt,
  /** It takes no messages here until it is turned on. */
  closed: Schema.optionalKey(Schema.Boolean),
  /** It left, and nothing says `machine` has it. */
  unconfirmed: Schema.optionalKey(Schema.Literal(true)),
  /** The note of the move does not read: `machine` is empty, and its routines are not known. */
  unreadable: Schema.optionalKey(Schema.Literal(true)),
});
export type JocaAssistantMove = typeof JocaAssistantMove.Type;

export const JocaAssistantMoveResult = Schema.Struct({
  move: Schema.NullOr(JocaAssistantMove),
  /** Whether the assistant is on this machine, or still arriving. */
  here: Schema.optionalKey(Schema.Literals(["absent", "arriving", "present"])),
});
export type JocaAssistantMoveResult = typeof JocaAssistantMoveResult.Type;

export const JocaAssistantRoutinesStartResult = Schema.Struct({
  started: NonNegativeInt,
  /** An alarm whose time went by, for one. */
  failed: NonNegativeInt,
});
export type JocaAssistantRoutinesStartResult = typeof JocaAssistantRoutinesStartResult.Type;

/** One opened with `joca.backupOpen`. */
export const JocaAssistantsInBackupInput = Schema.Struct({ requestId: TrimmedNonEmptyString });
export type JocaAssistantsInBackupInput = typeof JocaAssistantsInBackupInput.Type;

export const JocaAssistantsInBackupResult = Schema.Struct({
  assistants: Schema.Array(
    Schema.Struct({
      id: AssistantId,
      name: Schema.String,
      routines: NonNegativeInt,
      /** Already on this computer, so there is nothing to bring. */
      here: Schema.Boolean,
    }),
  ),
});
export type JocaAssistantsInBackupResult = typeof JocaAssistantsInBackupResult.Type;

export const JocaAssistantFromBackupInput = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  assistantId: AssistantId,
});
export type JocaAssistantFromBackupInput = typeof JocaAssistantFromBackupInput.Type;

export const JocaAssistantsSnapshot = Schema.Struct({
  assistants: Schema.Array(JocaAssistant),
  suspendedAt: Schema.NullOr(IsoDateTime),
  /** Stopped because this data came from a backup: the old computer may be doing the same work. */
  suspendedByRestore: Schema.optional(Schema.Boolean),
  import: Schema.NullOr(JocaAssistantImportStatus),
  databaseCopy: Schema.optional(Schema.NullOr(JocaDatabaseCopy)),
});
export type JocaAssistantsSnapshot = typeof JocaAssistantsSnapshot.Type;

export const JocaAssistantImageInput = Schema.Union([
  Schema.Struct({ attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)) }),
  Schema.Struct({ icon: TrimmedNonEmptyString.check(Schema.isMaxLength(80)) }),
]);
export type JocaAssistantImageInput = typeof JocaAssistantImageInput.Type;

export const JocaAssistantCreateInput = Schema.Struct({
  /** Becomes the assistant's id, so a repeated request does not create two. */
  requestId: AssistantId.check(Schema.isUUID()),
  name: JocaAssistantName,
  instructions: Schema.String.check(Schema.isMaxLength(20_000)),
  image: Schema.optional(Schema.NullOr(JocaAssistantImageInput)),
  voice: Schema.optional(Schema.NullOr(JocaAssistantVoice)),
  modelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  skillPaths: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type JocaAssistantCreateInput = typeof JocaAssistantCreateInput.Type;

export const JocaAssistantPatch = Schema.Struct({
  name: Schema.optionalKey(JocaAssistantName),
  voice: Schema.optionalKey(Schema.NullOr(JocaAssistantVoice)),
  modelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  proactivity: Schema.optionalKey(Schema.NullOr(JocaProactivity)),
});
export type JocaAssistantPatch = typeof JocaAssistantPatch.Type;

export const JocaAssistantUpdateInput = Schema.Struct({
  assistantId: AssistantId,
  baseRevision: PositiveInt,
  patch: JocaAssistantPatch,
});
export type JocaAssistantUpdateInput = typeof JocaAssistantUpdateInput.Type;

export const JocaAssistantImageSetInput = Schema.Struct({
  assistantId: AssistantId,
  image: Schema.NullOr(JocaAssistantImageInput),
});
export type JocaAssistantImageSetInput = typeof JocaAssistantImageSetInput.Type;

export const JocaAssistantResult = Schema.Struct({ assistant: JocaAssistant });
export type JocaAssistantResult = typeof JocaAssistantResult.Type;

export const JocaAssistantDeleteInput = Schema.Struct({
  assistantId: AssistantId,
  confirmName: Schema.String,
});
export type JocaAssistantDeleteInput = typeof JocaAssistantDeleteInput.Type;

export const JocaAssistantDeleteResult = Schema.Struct({ keptFolder: Schema.String });
export type JocaAssistantDeleteResult = typeof JocaAssistantDeleteResult.Type;

export const JocaAssistantSkillsReadInput = Schema.Struct({ assistantId: AssistantId });
export type JocaAssistantSkillsReadInput = typeof JocaAssistantSkillsReadInput.Type;

export const JocaAssistantSkillsSetInput = Schema.Struct({
  assistantId: AssistantId,
  add: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  remove: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type JocaAssistantSkillsSetInput = typeof JocaAssistantSkillsSetInput.Type;

export const JocaAssistantSkillsResult = Schema.Struct({
  skills: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      path: Schema.String,
      /** The SKILL.md it was copied from; null when the assistant has it from elsewhere. */
      origin: Schema.optional(Schema.NullOr(Schema.String)),
      /** Not as it was copied: deleting it loses something that exists nowhere else. */
      changed: Schema.optional(Schema.Boolean),
    }),
  ),
});
export type JocaAssistantSkillsResult = typeof JocaAssistantSkillsResult.Type;

/** Without an id, the methods that predate assistants mean the imported one. */
export const JocaAssistantTargetInput = Schema.Struct({
  assistantId: Schema.optional(AssistantId),
});
export type JocaAssistantTargetInput = typeof JocaAssistantTargetInput.Type;

export class JocaAssistantsError extends Schema.TaggedError<JocaAssistantsError>()(
  "JocaAssistantsError",
  {
    reason: Schema.Literals(["unavailable", "not-found", "invalid", "conflict", "busy", "io"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}
