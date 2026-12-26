import * as Schema from "effect/Schema";

import {
  AssistantId,
  IsoDateTime,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { JocaMemoryThreat } from "./jocaMemoria.ts";

export const JocaSkillSource = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("link"),
    url: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
  }),
  Schema.Struct({
    type: Schema.Literal("folder"),
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
  }),
]);
export type JocaSkillSource = typeof JocaSkillSource.Type;

/** Read from the skill's files. Nothing in them ran, and no model read them. */
export const JocaSkillAccess = Schema.Struct({
  /** Commands the agent runs by just opening the skill. */
  runsOnOpen: Schema.Boolean,
  /** Programs, and every file that is not plainly a text or an image. */
  scripts: Schema.Array(Schema.String),
  /** Commands and code it has or asks for, as they are written; in doubt they are here. */
  commands: Schema.optional(Schema.Array(Schema.String)),
  /** How many more there are than `commands` shows. */
  moreCommands: Schema.optional(NonNegativeInt),
  /** Its text is longer than what is looked at: there may be more than is said here. */
  notAllSeen: Schema.optional(Schema.Boolean),
  /** It tells the agent to download something and run it. */
  downloads: Schema.Boolean,
  /** Sites named in the files. */
  sites: Schema.Array(Schema.String),
  /** Tools the skill asks to use without asking each time. */
  tools: Schema.Array(Schema.String),
  /** It names keys, tokens or passwords. */
  secrets: Schema.Boolean,
  /** It names places outside the project, such as the person's own folder. */
  outsideProject: Schema.Boolean,
  /** Text that looks like an attack. */
  warnings: Schema.Array(JocaMemoryThreat),
});
export type JocaSkillAccess = typeof JocaSkillAccess.Type;

export const JocaSkillPreview = Schema.Struct({
  name: Schema.String,
  /** In the author's words. */
  description: Schema.String,
  /** The start of SKILL.md, to be shown as plain text. */
  excerpt: Schema.String,
  files: NonNegativeInt,
  bytes: NonNegativeInt,
  access: JocaSkillAccess,
  /** A skill with this name is already here. `person`: theirs, which the app does not replace. */
  existing: Schema.NullOr(Schema.Literals(["app", "person"])),
  /** The one the app installed was changed by hand since. */
  changed: Schema.Boolean,
  /** The one here has the app's mark but is not in its list: installing keeps it first. */
  unlisted: Schema.optional(Schema.Boolean),
});
export type JocaSkillPreview = typeof JocaSkillPreview.Type;

export const JocaSkillPreviewInput = Schema.Struct({ source: JocaSkillSource });
export type JocaSkillPreviewInput = typeof JocaSkillPreviewInput.Type;

export const JocaSkillPreviewResult = Schema.Struct({
  previewId: TrimmedNonEmptyString,
  /** More than one when the link holds several. */
  skills: Schema.Array(JocaSkillPreview),
});
export type JocaSkillPreviewResult = typeof JocaSkillPreviewResult.Type;

export const JocaSkillInstallInput = Schema.Struct({
  previewId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
});
export type JocaSkillInstallInput = typeof JocaSkillInstallInput.Type;

/** One that was updated or deleted, kept as it was in the person's folder. */
export const JocaSkillVersion = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** When it stopped being the one in use. */
  at: IsoDateTime,
  /** It has changes made by hand. */
  changed: Schema.Boolean,
});
export type JocaSkillVersion = typeof JocaSkillVersion.Type;

export const JocaInstalledSkill = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  source: JocaSkillSource,
  installedAt: IsoDateTime,
  /** Changed by hand since it was installed. */
  changed: Schema.Boolean,
  /** Newest first. */
  previous: Schema.Array(JocaSkillVersion),
});
export type JocaInstalledSkill = typeof JocaInstalledSkill.Type;

/** Written by an assistant and waiting in its folder for the person to install it. */
export const JocaSkillDraft = Schema.Struct({
  assistantId: AssistantId,
  assistantName: Schema.String,
  name: Schema.String,
  description: Schema.String,
  path: Schema.String,
});
export type JocaSkillDraft = typeof JocaSkillDraft.Type;

export const JocaSkillsResult = Schema.Struct({
  installed: Schema.Array(JocaInstalledSkill),
  drafts: Schema.Array(JocaSkillDraft),
  /** Deleted here, and still possible to bring back. */
  removed: Schema.Array(
    Schema.Struct({ name: Schema.String, previous: Schema.Array(JocaSkillVersion) }),
  ),
});
export type JocaSkillsResult = typeof JocaSkillsResult.Type;

export const JocaSkillRemoveInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  /** Without it, a skill the app installed; with it, this assistant's draft. */
  draftOf: Schema.optional(AssistantId),
  /** For one already deleted: its earlier versions too. */
  forget: Schema.optional(Schema.Boolean),
});
export type JocaSkillRemoveInput = typeof JocaSkillRemoveInput.Type;

export const JocaSkillGoBackInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  versionId: TrimmedNonEmptyString,
});
export type JocaSkillGoBackInput = typeof JocaSkillGoBackInput.Type;

export const JocaSkillsExplainInput = Schema.Struct({
  language: Schema.Literals(["pt", "en"]),
  skills: Schema.Array(
    Schema.Struct({
      name: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
      description: Schema.String.check(Schema.isMaxLength(4000)),
    }),
  ).check(Schema.isMaxLength(300)),
});
export type JocaSkillsExplainInput = typeof JocaSkillsExplainInput.Type;

export const JocaSkillsExplainResult = Schema.Struct({
  /** By skill name. One without a sentence keeps its own description. */
  explanations: Schema.Record(Schema.String, Schema.String),
});
export type JocaSkillsExplainResult = typeof JocaSkillsExplainResult.Type;

export const JocaSkillAskInput = Schema.Struct({
  assistantId: AssistantId,
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(4000)),
});
export type JocaSkillAskInput = typeof JocaSkillAskInput.Type;

export const JocaSkillAskResult = Schema.Struct({ threadId: ThreadId });
export type JocaSkillAskResult = typeof JocaSkillAskResult.Type;

export class JocaSkillsError extends Schema.TaggedError<JocaSkillsError>()("JocaSkillsError", {
  reason: Schema.Literals([
    "invalid-link",
    "unreachable",
    "not-a-skill",
    "unsafe",
    "too-big",
    "exists",
    "expired",
    "not-installed",
    "no-assistant",
    "io",
  ]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
