// JOCA: COFRE-SRV — cofre no servidor: palavras-passe, cartões, aprovadores e pagamentos.
import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { JocaCurrency, JocaPaymentState } from "./jocaRegisto.ts";
import { PreviewTabId } from "./preview.ts";

export const P256PublicJwk = Schema.Struct({
  kty: Schema.Literal("EC"),
  crv: Schema.Literal("P-256"),
  x: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  y: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
});
export type P256PublicJwk = typeof P256PublicJwk.Type;

export const JocaVaultCard = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: Schema.String,
  brand: Schema.String,
  last4: Schema.String,
  expMonth: Schema.Int,
  expYear: Schema.Int,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type JocaVaultCard = typeof JocaVaultCard.Type;

// Inputs carrying secrets are plain strings: the service validates them by hand, because a
// schema error would quote the card number.
export const JocaVaultCardAddInput = Schema.Struct({
  label: Schema.String,
  holder: Schema.String,
  number: Schema.String,
  expMonth: Schema.String,
  expYear: Schema.String,
  cvc: Schema.String,
});
export type JocaVaultCardAddInput = typeof JocaVaultCardAddInput.Type;

export const JocaVaultCardUpdateInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: Schema.optional(Schema.String),
  holder: Schema.optional(Schema.String),
  number: Schema.optional(Schema.String),
  expMonth: Schema.optional(Schema.String),
  expYear: Schema.optional(Schema.String),
  cvc: Schema.optional(Schema.String),
});
export type JocaVaultCardUpdateInput = typeof JocaVaultCardUpdateInput.Type;

export const JocaVaultCardRemoveInput = Schema.Struct({ id: TrimmedNonEmptyString });
export type JocaVaultCardRemoveInput = typeof JocaVaultCardRemoveInput.Type;

export const JocaVaultCardsList = Schema.Struct({ cards: Schema.Array(JocaVaultCard) });
export type JocaVaultCardsList = typeof JocaVaultCardsList.Type;

export const JocaVaultApprover = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: Schema.String,
  platform: Schema.Literals(["desktop", "android", "ios"]),
  createdAt: Schema.NullOr(IsoDateTime),
});
export type JocaVaultApprover = typeof JocaVaultApprover.Type;

/** Something to change because the vault was on a machine that lost access. Never its value. */
export const JocaVaultChange = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: Schema.Literals(["login", "totp", "pin", "apiKey", "card"]),
  /** The user, or the name the owner gave it. */
  name: Schema.String,
  site: Schema.String,
  /** The machine the vault was on. */
  machine: Schema.String,
  done: Schema.Boolean,
  /** The device that lost access has no identifier here: its name is all that matched. */
  byName: Schema.optionalKey(Schema.Boolean),
});
export type JocaVaultChange = typeof JocaVaultChange.Type;
export const JocaVaultChangeMarkInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  done: Schema.Boolean,
});
export type JocaVaultChangeMarkInput = typeof JocaVaultChangeMarkInput.Type;

const JocaVaultCopy = Schema.Struct({ entries: NonNegativeInt, changedAt: IsoDateTime });

export const JocaVaultStatus = Schema.Struct({
  state: Schema.Literals(["open", "noKey", "unreadable", "remote", "remoteUnavailable"]),
  /** Null = this machine keeps the vault. */
  host: Schema.NullOr(Schema.Struct({ environmentId: EnvironmentId, label: Schema.String })),
  // JOCA: JOCA-CHEFE — false while no machine was chosen here (no `maquina.json`); absent from older servers.
  chosen: Schema.optionalKey(Schema.Boolean),
  vaultId: Schema.NullOr(Schema.String),
  /** 0 when remote. */
  logins: NonNegativeInt,
  cards: NonNegativeInt,
  /** Empty when remote. */
  approvers: Schema.Array(JocaVaultApprover),
  /** True only on the vault machine with the vault open. */
  payments: Schema.Boolean,
  // JOCA: JOCA-CASA — where JOCA lives, chosen apart from the vault; absent from older servers.
  home: Schema.optionalKey(
    Schema.Struct({
      /** Null = JOCA lives on this machine. */
      host: Schema.NullOr(Schema.Struct({ environmentId: EnvironmentId, label: Schema.String })),
      chosen: Schema.Boolean,
    }),
  ),
  /** Fingerprint of the key this machine signs its vault requests with; absent when it has none. */
  machineKey: Schema.optionalKey(Schema.String),
  /** Codes, PINs, API keys and personal data. 0 when remote; absent from older servers. */
  items: Schema.optionalKey(NonNegativeInt),
  /** Null when remote: only the vault machine knows. */
  recovery: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        state: Schema.Literals(["missing", "ready"]),
        confirmedAt: Schema.NullOr(IsoDateTime),
      }),
    ),
  ),
  /** A move that has not ended: the vault answers here and refuses changes meanwhile. */
  move: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        id: TrimmedNonEmptyString,
        to: Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
        /** `confirming`: the copy arrived, but not the answer that it took over. */
        state: Schema.Literals(["sending", "confirming"]),
        startedAt: IsoDateTime,
      }),
    ),
  ),
  /** Another machine has this same vault open too. The owner picks one; nothing is removed. */
  twin: Schema.optionalKey(
    Schema.Struct({
      machine: Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
      here: JocaVaultCopy,
      there: JocaVaultCopy,
    }),
  ),
  /** Until every one is done; absent when there is nothing to change. */
  toChange: Schema.optionalKey(Schema.Array(JocaVaultChange)),
});
export type JocaVaultStatus = typeof JocaVaultStatus.Type;

export const JocaVaultHostSetInput = Schema.Struct({ host: Schema.NullOr(EnvironmentId) });
export type JocaVaultHostSetInput = typeof JocaVaultHostSetInput.Type;

/** `signature`: base64url of r‖s (64 bytes). */
export const JocaApprovalProof = Schema.Struct({
  deviceId: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  signature: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type JocaApprovalProof = typeof JocaApprovalProof.Type;

/** "aria-ref=e7" or CSS. */
export const JocaPayFieldRef = TrimmedNonEmptyString.check(Schema.isMaxLength(300));
export type JocaPayFieldRef = typeof JocaPayFieldRef.Type;

export const JocaPayFields = Schema.Struct({
  number: JocaPayFieldRef,
  expiry: Schema.optional(
    Schema.Struct({
      ref: JocaPayFieldRef,
      format: Schema.Literals(["MM/YY", "MM / YY", "MMYY", "MM/YYYY", "MM-YY"]),
    }),
  ),
  expiryMonth: Schema.optional(JocaPayFieldRef),
  expiryYear: Schema.optional(JocaPayFieldRef),
  cvc: Schema.optional(JocaPayFieldRef),
  holder: Schema.optional(JocaPayFieldRef),
});
export type JocaPayFields = typeof JocaPayFields.Type;

export const JocaPayInput = Schema.Struct({
  /** Default "pay". */
  action: Schema.optional(Schema.Literals(["pay", "bank_wait"])),
  /** bank_wait */
  paymentId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(100))),
  tabId: Schema.optional(PreviewTabId),
  amount: Schema.optional(TrimmedNonEmptyString.check(Schema.isPattern(/^\d{1,9}(\.\d{1,3})?$/))),
  currency: Schema.optional(JocaCurrency),
  merchant: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  card: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  fields: Schema.optional(JocaPayFields),
  submit: Schema.optional(JocaPayFieldRef),
});
export type JocaPayInput = typeof JocaPayInput.Type;

export const JocaPayResult = Schema.Struct({
  status: Schema.Literals(["waiting_owner", "refused", "paused", "bank_wait"]),
  paymentId: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
});
export type JocaPayResult = typeof JocaPayResult.Type;

export const JocaPaymentView = Schema.Struct({
  paymentId: TrimmedNonEmptyString,
  state: JocaPaymentState,
  threadId: ThreadId,
  amountMinor: NonNegativeInt,
  currency: JocaCurrency,
  /** "12,50 EUR" */
  amountText: Schema.String,
  /** From the page; `merchant` is what JOCA said. */
  pageHost: Schema.String,
  merchant: Schema.String,
  card: Schema.Struct({
    id: Schema.String,
    label: Schema.String,
    brand: Schema.String,
    last4: Schema.String,
  }),
  /** Origins of the card fields. */
  destinations: Schema.Array(Schema.String),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** Null once the request is no longer open. */
  challenge: Schema.NullOr(Schema.String),
});
export type JocaPaymentView = typeof JocaPaymentView.Type;

export const JocaPaymentReadInput = Schema.Struct({ paymentId: TrimmedNonEmptyString });
export type JocaPaymentReadInput = typeof JocaPaymentReadInput.Type;

export const JocaPaymentDecideInput = Schema.Struct({
  paymentId: TrimmedNonEmptyString,
  decision: Schema.Literals(["approve", "decline"]),
  proof: Schema.optional(JocaApprovalProof),
});
export type JocaPaymentDecideInput = typeof JocaPaymentDecideInput.Type;

export const JocaApproverEnrollInput = Schema.Struct({
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  platform: Schema.Literals(["android", "ios"]),
  publicKeyJwk: P256PublicJwk,
});
export type JocaApproverEnrollInput = typeof JocaApproverEnrollInput.Type;

export const JocaApproverEnrollResult = Schema.Struct({
  enrollmentId: TrimmedNonEmptyString,
  deviceId: TrimmedNonEmptyString,
  expiresAt: IsoDateTime,
});
export type JocaApproverEnrollResult = typeof JocaApproverEnrollResult.Type;

export const JocaApproverEnrollmentView = Schema.Struct({
  enrollmentId: TrimmedNonEmptyString,
  label: Schema.String,
  platform: Schema.Literals(["android", "ios"]),
  state: Schema.Literals(["open", "approved", "declined", "expired"]),
  expiresAt: IsoDateTime,
  challenge: Schema.NullOr(Schema.String),
});
export type JocaApproverEnrollmentView = typeof JocaApproverEnrollmentView.Type;

export const JocaApproverReadInput = Schema.Struct({ enrollmentId: TrimmedNonEmptyString });
export type JocaApproverReadInput = typeof JocaApproverReadInput.Type;

export const JocaApproverDecideInput = Schema.Struct({
  enrollmentId: TrimmedNonEmptyString,
  decision: Schema.Literals(["approve", "decline"]),
  proof: Schema.optional(JocaApprovalProof),
});
export type JocaApproverDecideInput = typeof JocaApproverDecideInput.Type;

export const JocaApproverRemoveInput = Schema.Struct({ id: TrimmedNonEmptyString });
export type JocaApproverRemoveInput = typeof JocaApproverRemoveInput.Type;

export const JocaVaultProofAction = Schema.Literals([
  "reveal",
  "recovery",
  "move",
  "moveCancel",
  "restore",
]);
export type JocaVaultProofAction = typeof JocaVaultProofAction.Type;

/** `target`: the item, machine, move or restore the proof is for; empty for `recovery`. */
export const JocaVaultChallengeInput = Schema.Struct({
  action: JocaVaultProofAction,
  target: Schema.String.check(Schema.isMaxLength(200)),
});
export type JocaVaultChallengeInput = typeof JocaVaultChallengeInput.Type;

export const JocaVaultChallenge = Schema.Struct({
  challengeId: TrimmedNonEmptyString,
  challenge: Schema.String,
  expiresAt: IsoDateTime,
});
export type JocaVaultChallenge = typeof JocaVaultChallenge.Type;

/** One use, for the action and target it was asked for. */
export const JocaVaultProof = Schema.Struct({
  challengeId: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  ...JocaApprovalProof.fields,
});
export type JocaVaultProof = typeof JocaVaultProof.Type;

export const JocaRecoveryStartInput = Schema.Struct({
  language: Schema.Literals(["pt", "en"]),
  proof: JocaVaultProof,
});
export type JocaRecoveryStartInput = typeof JocaRecoveryStartInput.Type;

/** The only time the phrase leaves the server. */
export const JocaRecoveryPhrase = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  words: Schema.Array(Schema.String),
  /** Three positions, 1 to 12, to type back. */
  confirm: Schema.Array(Schema.Int),
  expiresAt: IsoDateTime,
});
export type JocaRecoveryPhrase = typeof JocaRecoveryPhrase.Type;

export const JocaRecoveryConfirmInput = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  /** The words at the asked positions, in that order. */
  words: Schema.Array(Schema.String).check(Schema.isMaxLength(12)),
});
export type JocaRecoveryConfirmInput = typeof JocaRecoveryConfirmInput.Type;

/** 32 random bytes in hex, made by the app that asks: only who took part in the move knows it. */
export const JocaVaultMoveId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export type JocaVaultMoveId = typeof JocaVaultMoveId.Type;

export const JocaVaultMoveInput = Schema.Struct({
  destinationId: EnvironmentId,
  expectedVaultId: TrimmedNonEmptyString,
  moveId: JocaVaultMoveId,
  proof: JocaVaultProof,
});
export type JocaVaultMoveInput = typeof JocaVaultMoveInput.Type;

/**
 * The owner tells the destination which vault to expect, from an app connected to both machines.
 * Good for that one move, for ten minutes.
 */
export const JocaVaultMoveExpectInput = Schema.Struct({
  moveId: JocaVaultMoveId,
  vaultId: TrimmedNonEmptyString,
  /** `machineKey` in the status of the machine it comes from. */
  fromKey: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
export type JocaVaultMoveExpectInput = typeof JocaVaultMoveExpectInput.Type;
export const JocaVaultMoveExpected = Schema.Struct({ expiresAt: IsoDateTime });
export type JocaVaultMoveExpected = typeof JocaVaultMoveExpected.Type;

/** With a proof it stops even when the other machine does not answer. */
export const JocaVaultMoveCancelInput = Schema.Struct({
  moveId: TrimmedNonEmptyString,
  proof: Schema.optional(JocaVaultProof),
});
export type JocaVaultMoveCancelInput = typeof JocaVaultMoveCancelInput.Type;

export const JocaVaultItemKind = Schema.Literals(["totp", "pin", "apiKey", "personal"]);
export type JocaVaultItemKind = typeof JocaVaultItemKind.Type;

export const JocaPersonalField = Schema.Literals([
  "name",
  "email",
  "phone",
  "nif",
  "address",
  "postalCode",
  "city",
  "country",
]);
export type JocaPersonalField = typeof JocaPersonalField.Type;

/** What anyone may see: never a value. */
export const JocaVaultItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: JocaVaultItemKind,
  label: Schema.String,
  /** Origins it fills on, and nowhere else. */
  sites: Schema.Array(Schema.String),
  /** `personal`: the fields that have a value. */
  fields: Schema.Array(JocaPersonalField),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type JocaVaultItem = typeof JocaVaultItem.Type;

export const JocaVaultItemsList = Schema.Struct({ items: Schema.Array(JocaVaultItem) });
export type JocaVaultItemsList = typeof JocaVaultItemsList.Type;

export const JocaPersonalValues = Schema.Struct({
  name: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  phone: Schema.optional(Schema.String),
  nif: Schema.optional(Schema.String),
  address: Schema.optional(Schema.String),
  postalCode: Schema.optional(Schema.String),
  city: Schema.optional(Schema.String),
  country: Schema.optional(Schema.String),
});
export type JocaPersonalValues = typeof JocaPersonalValues.Type;

/** Plain strings, checked by hand: a schema error would quote the secret. */
export const JocaVaultItemSaveInput = Schema.Struct({
  /** Absent: a new item. */
  id: Schema.optional(TrimmedNonEmptyString),
  kind: JocaVaultItemKind,
  label: Schema.String,
  sites: Schema.Array(Schema.String).check(Schema.isMaxLength(20)),
  /** `totp`: the setup key or the `otpauth://` link. Absent on a change keeps the saved one. */
  secret: Schema.optional(Schema.String),
  /** Present fields replace the saved ones; an empty one clears it. */
  personal: Schema.optional(JocaPersonalValues),
});
export type JocaVaultItemSaveInput = typeof JocaVaultItemSaveInput.Type;

export const JocaVaultItemRemoveInput = Schema.Struct({ id: TrimmedNonEmptyString });
export type JocaVaultItemRemoveInput = typeof JocaVaultItemRemoveInput.Type;

export const JocaVaultItemRevealInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  proof: JocaVaultProof,
});
export type JocaVaultItemRevealInput = typeof JocaVaultItemRevealInput.Type;

/** `totp` gives the code of the moment, never the setup key. */
export const JocaVaultItemRevealed = Schema.Struct({
  secret: Schema.optional(Schema.String),
  /** `totp`: how long the code still works. */
  expiresInMs: Schema.optional(NonNegativeInt),
  personal: Schema.optional(JocaPersonalValues),
  /** An old version of a saved password that had a note. */
  note: Schema.optional(Schema.String),
});
export type JocaVaultItemRevealed = typeof JocaVaultItemRevealed.Type;

export const JocaVaultFillInput = Schema.Struct({
  /** Not for `login`, which types on the assistant's own screen. */
  tabId: Schema.optional(PreviewTabId),
  kind: Schema.Literals(["login", ...JocaVaultItemKind.literals]),
  /** The item's name, when several fit this site. */
  item: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  fields: Schema.optional(
    Schema.Array(
      Schema.Struct({ ref: JocaPayFieldRef, value: Schema.optional(JocaPersonalField) }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  ),
});
export type JocaVaultFillInput = typeof JocaVaultFillInput.Type;

export const JocaVaultFillResult = Schema.Struct({
  status: Schema.Literals(["filled", "refused"]),
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
});
export type JocaVaultFillResult = typeof JocaVaultFillResult.Type;

/** `detail` is English like the neighbouring errors and never carries a value from the vault. */
export class JocaVaultError extends Schema.TaggedError<JocaVaultError>()("JocaVaultError", {
  reason: Schema.Literals([
    "unavailable",
    "noKey",
    "unreadable",
    "remote",
    "not-found",
    "invalid",
    "conflict",
    "expired",
    "biometric",
    "io",
  ]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

const JocaVaultEntryKind = Schema.Literals(["login", "totp", "pin", "apiKey", "personal", "card"]);
export type JocaVaultEntryKind = typeof JocaVaultEntryKind.Type;

/** What a change to a saved entry touched. */
export const JocaVaultVersionChange = Schema.Literals([
  "password",
  "username",
  "note",
  "name",
  "sites",
  "value",
]);
export type JocaVaultVersionChange = typeof JocaVaultVersionChange.Type;

export const JocaVaultVersionedEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: JocaVaultEntryKind,
  /** The user of a password, or the name the owner gave the item. */
  name: Schema.String,
  site: Schema.String,
  /** Newest first. */
  versions: Schema.Array(
    Schema.Struct({
      version: TrimmedNonEmptyString,
      /** When this one was replaced. */
      at: IsoDateTime,
      changed: Schema.Array(JocaVaultVersionChange),
    }),
  ),
});
export type JocaVaultVersionedEntry = typeof JocaVaultVersionedEntry.Type;

/** Only the entries that changed at least once. Never a value. */
export const JocaVaultVersionsList = Schema.Struct({
  entries: Schema.Array(JocaVaultVersionedEntry),
});
export type JocaVaultVersionsList = typeof JocaVaultVersionsList.Type;

export const JocaVaultVersionInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  version: TrimmedNonEmptyString,
});
export type JocaVaultVersionInput = typeof JocaVaultVersionInput.Type;

export const JocaVaultVersionRevealInput = Schema.Struct({
  ...JocaVaultVersionInput.fields,
  proof: JocaVaultProof,
});
export type JocaVaultVersionRevealInput = typeof JocaVaultVersionRevealInput.Type;

export const JocaVaultImportChoice = Schema.Literals(["keep", "replace", "both"]);
export type JocaVaultImportChoice = typeof JocaVaultImportChoice.Type;

/** A file of passwords (base64), or a copy of the vault that was put aside on this machine. */
export const JocaVaultImportSource = Schema.Union([
  // Plain strings: a schema check would quote the content in its error.
  Schema.Struct({ kind: Schema.Literal("file"), content: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("aside"), id: Schema.String }),
]);
export type JocaVaultImportSource = typeof JocaVaultImportSource.Type;

export const JocaVaultImportPlanInput = Schema.Struct({ source: JocaVaultImportSource });
export type JocaVaultImportPlanInput = typeof JocaVaultImportPlanInput.Type;

export const JocaVaultImportApplyInput = Schema.Struct({
  source: JocaVaultImportSource,
  /** One per conflict the person decided; the others keep what is in the vault. */
  choices: Schema.Array(Schema.Struct({ key: Schema.String, choice: JocaVaultImportChoice })),
});
export type JocaVaultImportApplyInput = typeof JocaVaultImportApplyInput.Type;

export const JocaVaultImportSkipReason = Schema.Literals([
  "noSite",
  "app",
  "noPassword",
  "tooLong",
  "secureNote",
  "card",
  "identity",
  /** The line came in, without its two-step code. */
  "code",
  /** The line came in, without its note. */
  "noteTooLong",
  /** The line came in, without the addresses past the fifth. */
  "extraSites",
  /** The line did not come in: more columns than the header, so something would be cut. */
  "extraColumns",
  /** The line did not come in: a quote out of place would cut a value or glue lines together. */
  "brokenQuotes",
]);
export type JocaVaultImportSkipReason = typeof JocaVaultImportSkipReason.Type;

export const JocaVaultImportUnreadableReason = Schema.Literals([
  "empty",
  "format",
  "zip",
  "json",
  /** A quote opens and never closes: the file is cut. */
  "cut",
  "tooBig",
]);
export type JocaVaultImportUnreadableReason = typeof JocaVaultImportUnreadableReason.Type;

const JocaVaultImportCounts = Schema.Struct({
  logins: NonNegativeInt,
  codes: NonNegativeInt,
  others: NonNegativeInt,
  cards: NonNegativeInt,
});
export type JocaVaultImportCounts = typeof JocaVaultImportCounts.Type;

/** Same site and user (or same name), another value. Never a value. */
export const JocaVaultImportConflict = Schema.Struct({
  key: Schema.String,
  kind: JocaVaultEntryKind,
  name: Schema.String,
  site: Schema.String,
});
export type JocaVaultImportConflict = typeof JocaVaultImportConflict.Type;

/** What the vault says an import would do. */
export const JocaVaultImportComparison = Schema.Struct({
  added: JocaVaultImportCounts,
  equal: NonNegativeInt,
  conflicts: Schema.Array(JocaVaultImportConflict),
  /** Old versions that would come back to entries already in the vault. */
  versions: Schema.optionalKey(NonNegativeInt),
});
export type JocaVaultImportComparison = typeof JocaVaultImportComparison.Type;

export const JocaVaultImportPlan = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("unreadable"),
    reason: JocaVaultImportUnreadableReason,
  }),
  Schema.Struct({
    status: Schema.Literal("ready"),
    format: Schema.Literals(["chrome", "firefox", "safari", "bitwarden", "other", "aside"]),
    ...JocaVaultImportComparison.fields,
    /** Accounts the file has on several lines: the last one counts, unless the owner keeps all. */
    repeated: Schema.optionalKey(
      Schema.Array(Schema.Struct({ ...JocaVaultImportConflict.fields, lines: NonNegativeInt })),
    ),
    /** Lines of the file that did not come in, or came in without something. */
    skipped: Schema.Array(
      Schema.Struct({ line: NonNegativeInt, reason: JocaVaultImportSkipReason }),
    ),
  }),
]);
export type JocaVaultImportPlan = typeof JocaVaultImportPlan.Type;

export const JocaVaultImportResult = Schema.Struct({
  added: NonNegativeInt,
  replaced: NonNegativeInt,
  kept: NonNegativeInt,
  both: NonNegativeInt,
  equal: NonNegativeInt,
  /** Old versions that did not fit beside the ones the entry already had. */
  leftOutVersions: Schema.optionalKey(NonNegativeInt),
});
export type JocaVaultImportResult = typeof JocaVaultImportResult.Type;

export const JocaVaultAsideList = Schema.Struct({
  copies: Schema.Array(
    Schema.Struct({
      id: TrimmedNonEmptyString,
      savedAt: IsoDateTime,
      entries: NonNegativeInt,
    }),
  ),
});
export type JocaVaultAsideList = typeof JocaVaultAsideList.Type;

const VersaoDoLoginImportada = Schema.Struct({
  vid: Schema.optionalKey(Schema.String),
  ate: Schema.Number,
  username: Schema.String,
  password: Schema.String,
  nota: Schema.optionalKey(Schema.String),
});
const TotpImportado = Schema.Struct({
  chave: Schema.String,
  algoritmo: Schema.Literals(["sha1", "sha256", "sha512"]),
  digitos: Schema.Number,
  periodo: Schema.Number,
});
const VersaoDoItemImportada = Schema.Struct({
  vid: Schema.optionalKey(Schema.String),
  ate: Schema.String,
  label: Schema.String,
  sites: Schema.Array(Schema.String),
  valor: Schema.optionalKey(Schema.String),
  totp: Schema.optionalKey(TotpImportado),
  dados: Schema.optionalKey(JocaPersonalValues),
});

/** An entry on its way into the vault. `key` says which one a choice is about. */
export const JocaCofreEntradaImportada = Schema.Union([
  Schema.Struct({
    tipo: Schema.Literal("login"),
    key: Schema.String,
    origin: Schema.String,
    username: Schema.String,
    password: Schema.String,
    nota: Schema.optional(Schema.String),
    reserva: Schema.optional(Schema.Boolean),
    /** From a copy of the vault: what it was before. */
    anteriores: Schema.optionalKey(Schema.Array(VersaoDoLoginImportada)),
  }),
  Schema.Struct({
    tipo: Schema.Literal("item"),
    key: Schema.String,
    kind: JocaVaultItemKind,
    label: Schema.String,
    sites: Schema.Array(Schema.String),
    valor: Schema.optional(Schema.String),
    totp: Schema.optional(TotpImportado),
    dados: Schema.optional(JocaPersonalValues),
    anteriores: Schema.optionalKey(Schema.Array(VersaoDoItemImportada)),
  }),
  Schema.Struct({
    tipo: Schema.Literal("cartao"),
    key: Schema.String,
    label: Schema.String,
    brand: Schema.String,
    last4: Schema.String,
    expMonth: Schema.Number,
    expYear: Schema.Number,
    holder: Schema.String,
    number: Schema.String,
    cvc: Schema.String,
  }),
]);
export type JocaCofreEntradaImportada = typeof JocaCofreEntradaImportada.Type;

// Desktop app ↔ its server, over the browser channel's fds. Passwords travel only on this local channel.
const Login = Schema.Struct({
  origin: Schema.String,
  username: Schema.String,
  password: Schema.String,
});

export const JocaCofreDesktopPedido = Schema.Union([
  Schema.Struct({ op: Schema.Literal("estado") }),
  Schema.Struct({ op: Schema.Literal("listar") }),
  Schema.Struct({ op: Schema.Literal("oferta"), ...Login.fields }),
  Schema.Struct({ op: Schema.Literal("guardar"), ...Login.fields }),
  Schema.Struct({ op: Schema.Literal("nunca"), origin: Schema.String }),
  Schema.Struct({ op: Schema.Literal("esquecerNunca"), origin: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("editar"),
    id: Schema.String,
    username: Schema.optional(Schema.String),
    password: Schema.optional(Schema.String),
  }),
  Schema.Struct({ op: Schema.Literal("apagar"), id: Schema.String }),
  Schema.Struct({ op: Schema.Literal("sugerir"), origin: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("paraPreencher"),
    origin: Schema.String,
    id: Schema.optional(Schema.String),
    username: Schema.optional(Schema.String),
  }),
  Schema.Struct({ op: Schema.Literal("mostrar"), id: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("importar"),
    entradas: Schema.Array(
      Schema.Struct({
        ...Login.fields,
        createdAt: Schema.optional(Schema.Number),
        updatedAt: Schema.optional(Schema.Number),
        lastUsedAt: Schema.optional(Schema.Number),
      }),
    ).check(Schema.isMaxLength(5000)),
    nunca: Schema.Array(Schema.String).check(Schema.isMaxLength(5000)),
  }),
  Schema.Struct({
    op: Schema.Literal("compararImportacao"),
    entradas: Schema.Array(JocaCofreEntradaImportada),
  }),
  Schema.Struct({
    op: Schema.Literal("importarEntradas"),
    entradas: Schema.Array(JocaCofreEntradaImportada),
    escolhas: JocaVaultImportApplyInput.fields.choices,
  }),
  Schema.Struct({ op: Schema.Literal("versoes") }),
  Schema.Struct({ op: Schema.Literal("verVersao"), ...JocaVaultVersionInput.fields }),
  Schema.Struct({ op: Schema.Literal("reporVersao"), ...JocaVaultVersionInput.fields }),
  Schema.Struct({ op: Schema.Literal("itens") }),
  Schema.Struct({ op: Schema.Literal("guardarItem"), item: JocaVaultItemSaveInput }),
  Schema.Struct({ op: Schema.Literal("apagarItem"), id: Schema.String }),
  Schema.Struct({ op: Schema.Literal("mostrarItem"), id: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("itemParaPreencher"),
    kind: JocaVaultItemKind,
    origin: Schema.String,
    nome: Schema.optional(Schema.String),
    campos: Schema.Array(JocaPersonalField),
  }),
  /** What the machine that asks needs to seal its own backups; it opens no other machine's. */
  Schema.Struct({ op: Schema.Literal("chaveDeCopia") }),
]);
export type JocaCofreDesktopPedido = typeof JocaCofreDesktopPedido.Type;

export const JocaCofreDesktopResposta = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), valor: Schema.Unknown }),
  Schema.Struct({
    ok: Schema.Literal(false),
    motivo: Schema.Literals([
      "indisponivel",
      "sem-chave",
      "ilegivel",
      "remoto",
      "nao-encontrada",
      "duplicada",
      "invalida",
      "gravacao",
    ]),
    detalhe: Schema.optional(Schema.String),
  }),
]);
export type JocaCofreDesktopResposta = typeof JocaCofreDesktopResposta.Type;

// Backups and restore (`joca.backup*`).
/**
 * Where copies are. On this machine `folderRef` is a folder (or one copy's own path); on a linked
 * machine it is null, the place that machine keeps for copies it receives.
 */
export const JocaBackupPlace = Schema.Struct({
  environmentId: EnvironmentId,
  folderRef: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(1000))),
});
export type JocaBackupPlace = typeof JocaBackupPlace.Type;

/** One copy. It says nothing about the phrase. */
export const JocaBackupRef = Schema.Struct({
  ...JocaBackupPlace.fields,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
});
export type JocaBackupRef = typeof JocaBackupRef.Type;

export const JocaBackupErrorCode = Schema.Literals([
  "noPhrase",
  "vaultUnavailable",
  "noDestination",
  "destination",
  "space",
  "phrase",
  "damaged",
  "newerVersion",
  "conflict",
  "interrupted",
  "failed",
]);
export type JocaBackupErrorCode = typeof JocaBackupErrorCode.Type;

export const JocaBackupRun = Schema.Struct({
  runId: TrimmedNonEmptyString,
  state: Schema.Literals(["running", "done", "failed"]),
  startedAt: IsoDateTime,
  finishedAt: Schema.NullOr(IsoDateTime),
  errorCode: Schema.NullOr(JocaBackupErrorCode),
});
export type JocaBackupRun = typeof JocaBackupRun.Type;

export const JocaBackupStatus = Schema.Struct({
  daily: Schema.Boolean,
  destination: Schema.NullOr(JocaBackupPlace),
  /** How many copies of this machine stay; older ones go. */
  keep: Schema.Int,
  run: Schema.NullOr(JocaBackupRun),
  lastSuccessAt: Schema.NullOr(IsoDateTime),
  /** Restored conversations that show after this server starts again. */
  restartPending: Schema.Boolean,
  /** The last start could not put them in place; what was here stayed. */
  restoreFailed: Schema.Boolean,
});
export type JocaBackupStatus = typeof JocaBackupStatus.Type;

export const JocaBackupConfigureInput = Schema.Struct({
  daily: Schema.optional(Schema.Boolean),
  destination: Schema.optional(Schema.NullOr(JocaBackupPlace)),
  keep: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(60)),
  ),
});
export type JocaBackupConfigureInput = typeof JocaBackupConfigureInput.Type;

const RequestId = TrimmedNonEmptyString.check(Schema.isPattern(/^[A-Za-z0-9-]{8,64}$/));

export const JocaBackupRunInput = Schema.Struct({ requestId: RequestId });
export type JocaBackupRunInput = typeof JocaBackupRunInput.Type;

export const JocaBackupCopy = Schema.Struct({
  ref: JocaBackupRef,
  createdAt: IsoDateTime,
  /** The machine it came from. */
  environmentId: Schema.String,
  sizeBytes: NonNegativeInt,
});
export type JocaBackupCopy = typeof JocaBackupCopy.Type;

export const JocaBackupCopies = Schema.Struct({ copies: Schema.Array(JocaBackupCopy) });
export type JocaBackupCopies = typeof JocaBackupCopies.Type;

/** What the next copy would take, told before making it. */
export const JocaBackupPreview = Schema.Struct({
  sections: Schema.Array(
    Schema.Struct({ id: Schema.String, items: NonNegativeInt, sizeBytes: NonNegativeInt }),
  ),
  /** Before compression, so the copy is usually smaller. */
  sizeBytes: NonNegativeInt,
  /** What no copy takes. `vaultElsewhere`: the vault lives on another machine. */
  leftOut: Schema.Array(
    Schema.Literals([
      "projectFiles",
      "screenRecordings",
      "linkedAccounts",
      "appSettings",
      "deletedAssistants",
      "activityHistory",
      "agentSessions",
      "vaultElsewhere",
    ]),
  ),
  /** Shortcuts inside those folders: not followed, so not copied. */
  skippedLinks: NonNegativeInt,
});
export type JocaBackupPreview = typeof JocaBackupPreview.Type;

/** Checks the whole copy and changes nothing in use. `phrase` is a plain string, never quoted. */
export const JocaBackupOpenInput = Schema.Struct({
  backupRef: JocaBackupRef,
  requestId: RequestId,
  phrase: Schema.String.check(Schema.isMaxLength(1000)),
});
export type JocaBackupOpenInput = typeof JocaBackupOpenInput.Type;

export const JocaBackupOpened = Schema.Struct({
  requestId: RequestId,
  createdAt: IsoDateTime,
  machine: Schema.String,
  sections: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      items: NonNegativeInt,
      /** False: this app does not know it and skips it. */
      known: Schema.Boolean,
      /** There is something here it would take the place of. */
      replaces: Schema.Boolean,
    }),
  ),
  /** Something here would be replaced: `joca.backupRestore` then needs `replace` and a proof. */
  needsProof: Schema.Boolean,
});
export type JocaBackupOpened = typeof JocaBackupOpened.Type;

export const JocaBackupRestoreInput = Schema.Struct({
  backupRef: JocaBackupRef,
  /** The one given to `joca.backupOpen`. */
  requestId: RequestId,
  replace: Schema.Boolean,
  proof: Schema.optional(JocaVaultProof),
});
export type JocaBackupRestoreInput = typeof JocaBackupRestoreInput.Type;

export const JocaBackupRestored = Schema.Struct({
  sections: Schema.Array(Schema.String),
  restartNeeded: Schema.Boolean,
});
export type JocaBackupRestored = typeof JocaBackupRestored.Type;

export const JocaBackupRestoreCancelInput = Schema.Struct({ requestId: RequestId });
export type JocaBackupRestoreCancelInput = typeof JocaBackupRestoreCancelInput.Type;

export class JocaBackupError extends Schema.TaggedError<JocaBackupError>()("JocaBackupError", {
  code: JocaBackupErrorCode,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
