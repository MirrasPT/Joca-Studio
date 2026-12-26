// JOCA: ASSIST — o assistente pessoal: o servidor garante a pasta e o projeto «JOCA».
import * as Schema from "effect/Schema";

import {
  AssistantId,
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const JocaAssistantEnsureResult = Schema.Struct({
  projectId: ProjectId,
  workspaceRoot: TrimmedNonEmptyString,
});
export type JocaAssistantEnsureResult = typeof JocaAssistantEnsureResult.Type;

// JOCA: LIMPO — o chat principal do JOCA, criado pelo servidor se ainda não existe.
export const JocaMainChatEnsureResult = Schema.Struct({ projectId: ProjectId, threadId: ThreadId });
export type JocaMainChatEnsureResult = typeof JocaMainChatEnsureResult.Type;

// JOCA: JOCA-V2 — o escritório do JOCA: as instruções e as preferências que só valem no chat dele.
// Só estes dois nomes se leem e escrevem pela RPC; nunca um caminho.
export const JOCA_OFFICE_FILES = ["INSTRUCOES.md", "PREFERENCIAS.md"] as const;
export const JocaOfficeFileName = Schema.Literals(JOCA_OFFICE_FILES);
export type JocaOfficeFileName = typeof JocaOfficeFileName.Type;

export const JOCA_OFFICE_MAX_LENGTH = 20_000;

export const JocaOfficeFile = Schema.Struct({
  name: JocaOfficeFileName,
  /** "" when the file does not exist yet. */
  content: Schema.String,
  updatedAt: Schema.NullOr(IsoDateTime),
  /** Names what `content` says; absent from servers from before it. */
  revision: Schema.optional(Schema.String),
  /** Lines JOCA does not see: they look like a secret or a hidden order. */
  blockedLines: NonNegativeInt,
});
export type JocaOfficeFile = typeof JocaOfficeFile.Type;

export const JocaOfficeSnapshot = Schema.Struct({
  folder: Schema.String,
  /** Always INSTRUCOES.md then PREFERENCIAS.md. */
  files: Schema.Array(JocaOfficeFile),
  maxLength: NonNegativeInt,
});
export type JocaOfficeSnapshot = typeof JocaOfficeSnapshot.Type;

export const JocaOfficeWriteInput = Schema.Struct({
  assistantId: Schema.optional(AssistantId),
  name: JocaOfficeFileName,
  content: Schema.String.check(Schema.isMaxLength(JOCA_OFFICE_MAX_LENGTH)),
  /**
   * The `updatedAt` of the file the person started from: if it changed since, nothing is written.
   * Clients from before this leave it out, and the last one to save wins.
   */
  readUpdatedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  /** The `revision` of that file, which counts instead of the date. */
  readRevision: Schema.optional(Schema.String),
});
export type JocaOfficeWriteInput = typeof JocaOfficeWriteInput.Type;

export class JocaOfficeError extends Schema.TaggedError<JocaOfficeError>()("JocaOfficeError", {
  reason: Schema.Literals(["invalid", "io", "conflict"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
