// JOCA: CONEXOES — Definições → Conexões: chaves de API injetadas nos agentes, contas Google do `gws`
// e CLIs com sessão. Os servidores MCP vivem em `mcpServers` (settings.ts); aqui só o que é do JOCA.
// Segredos nunca passam por aqui: as settings guardam metadados e os 4 últimos caracteres.
import * as Schema from "effect/Schema";

import { McpServerName } from "./agentTools.ts";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Lowercase letters, digits, `-` and `_`, starting with a letter: safe as a file and folder name. */
export const JocaConnectionId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(40),
  Schema.isPattern(/^[a-z][a-z0-9_-]*$/),
);
export type JocaConnectionId = typeof JocaConnectionId.Type;

/** An API key every agent session gets as an environment variable; its value is in the secret store. */
export const JocaApiKey = Schema.Struct({
  id: JocaConnectionId,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  variable: TrimmedNonEmptyString.check(
    Schema.isMaxLength(128),
    Schema.isPattern(/^[A-Z_][A-Z0-9_]*$/),
  ),
  enabled: Schema.Boolean,
  /** The key's last four characters, to tell keys apart; never more. */
  last4: Schema.String.check(Schema.isMaxLength(4)),
  connectedAt: IsoDateTime,
});
export type JocaApiKey = typeof JocaApiKey.Type;

/** A Google account of the `gws` CLI. Its config folder is `~/.config/gws` for `personal`, else `gws-<id>`. */
export const JocaGoogleAccount = Schema.Struct({
  id: JocaConnectionId,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
});
export type JocaGoogleAccount = typeof JocaGoogleAccount.Type;

export const JocaApiKeyView = Schema.Struct({
  ...JocaApiKey.fields,
  /** The secret store holds a value for it. */
  stored: Schema.Boolean,
});
export type JocaApiKeyView = typeof JocaApiKeyView.Type;

export const JocaGoogleAccountView = Schema.Struct({
  id: JocaConnectionId,
  label: Schema.String,
  folder: Schema.String,
  /** Listed in settings, found as a `gws*` folder, or both. */
  source: Schema.Literals(["settings", "detected", "both"]),
  status: Schema.Literals(["connected", "signed-out", "unknown"]),
  /** The signed-in address, as `gws auth status` reports it. */
  user: Schema.NullOr(Schema.String),
});
export type JocaGoogleAccountView = typeof JocaGoogleAccountView.Type;

export const JocaCliId = Schema.Literals(["gws", "gh"]);
export type JocaCliId = typeof JocaCliId.Type;

export const JocaCliView = Schema.Struct({
  id: JocaCliId,
  installed: Schema.Boolean,
  /** Accounts the CLI reports; `gws` lists them under the Google accounts instead. */
  accounts: Schema.Array(Schema.Struct({ login: Schema.String, active: Schema.Boolean })),
  loginCommand: Schema.String,
  /** It did not answer now, so `installed` and `accounts` say nothing. */
  unconfirmed: Schema.optionalKey(Schema.Literal(true)),
});
export type JocaCliView = typeof JocaCliView.Type;

export const JocaConnectionsSnapshot = Schema.Struct({
  apiKeys: Schema.Array(JocaApiKeyView),
  googleAccounts: Schema.Array(JocaGoogleAccountView),
  clis: Schema.Array(JocaCliView),
  // JOCA: TAREFAS — the connected task service (one per install); connected from a chat.
  tasks: Schema.optionalKey(
    Schema.Struct({ name: Schema.String, domain: Schema.optionalKey(Schema.String) }),
  ),
});
export type JocaConnectionsSnapshot = typeof JocaConnectionsSnapshot.Type;

export const JocaConnectionsReadInput = Schema.Struct({
  /**
   * `known` answers at once, with what the last reading of each service found. `google` and `github`
   * ask only that service, so a slow one holds nobody else. Absent waits for all of them.
   */
  part: Schema.optionalKey(Schema.Literals(["known", "google", "github"])),
});
export type JocaConnectionsReadInput = typeof JocaConnectionsReadInput.Type;

// Plain strings: the server validates them by hand, so an error never quotes a key.
export const JocaConnectionsUpdateInput = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("apiKeySave"),
    /** Absent for a new key. */
    id: Schema.optional(JocaConnectionId),
    label: Schema.String,
    variable: Schema.String,
    /** Absent or empty keeps the stored value. */
    value: Schema.optional(Schema.String),
    enabled: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ action: Schema.Literal("apiKeyRemove"), id: JocaConnectionId }),
  Schema.Struct({
    action: Schema.Literal("googleAccountSave"),
    id: Schema.String,
    label: Schema.String,
  }),
  Schema.Struct({ action: Schema.Literal("googleAccountRemove"), id: JocaConnectionId }),
  // JOCA: TAREFAS
  Schema.Struct({ action: Schema.Literal("tasksRemove") }),
]);
export type JocaConnectionsUpdateInput = typeof JocaConnectionsUpdateInput.Type;

export const JocaConnectionLoginInput = Schema.Union([
  Schema.Struct({ cli: Schema.Literal("gws"), accountId: JocaConnectionId }),
  Schema.Struct({ cli: Schema.Literal("gh") }),
]);
export type JocaConnectionLoginInput = typeof JocaConnectionLoginInput.Type;

/**
 * Opens a new JOCA chat that uses this MCP server once, so its sign-in notice shows there. A fresh chat,
 * because a running agent session only gets the servers it started with.
 */
export const JocaConnectionTryInput = Schema.Struct({
  server: McpServerName,
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
});
export type JocaConnectionTryInput = typeof JocaConnectionTryInput.Type;

export const JocaConnectionLoginResult = Schema.Struct({
  /** A terminal window opened with the command; otherwise run `command` by hand. */
  opened: Schema.Boolean,
  command: Schema.String,
  /**
   * The page to approve on, then `joca.connectionLoginFinish`. gws: with the address it lands on;
   * gh: after typing `userCode` there.
   */
  authorizationUrl: Schema.optional(Schema.String),
  userCode: Schema.optional(Schema.String),
});
export type JocaConnectionLoginResult = typeof JocaConnectionLoginResult.Type;

export const JocaConnectionLoginFinishInput = Schema.Union([
  Schema.Struct({
    cli: Schema.Literal("gws"),
    accountId: JocaConnectionId,
    callbackUrl: Schema.String.check(Schema.isMaxLength(16_384)),
  }),
  Schema.Struct({ cli: Schema.Literal("gh") }),
]);
export type JocaConnectionLoginFinishInput = typeof JocaConnectionLoginFinishInput.Type;

export class JocaConnectionError extends Schema.TaggedError<JocaConnectionError>()(
  "JocaConnectionError",
  {
    reason: Schema.Literals(["invalid", "not-found", "io", "unsupported"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}
