// Joca Studio — o que os ecrãs do cofre e das cópias têm em comum na web e no telemóvel: a prova de que é o
// dono, em que ponto estão as cópias e os campos dos tipos novos. Os textos resolvem-se no ecrã
// (`useMessages`) e traduzem-se em `../joca/textos/cofre.ts`.
import type {
  JocaApprovalProof,
  JocaBackupErrorCode,
  JocaBackupStatus,
  JocaNotice,
  JocaPersonalField,
  JocaVaultChallenge,
  JocaVaultChange,
  JocaVaultEntryKind,
  JocaVaultImportPlan,
  JocaVaultImportSkipReason,
  JocaVaultImportUnreadableReason,
  JocaVaultItemKind,
  JocaVaultMoveExpectInput,
  JocaVaultProof,
  JocaVaultProofAction,
  JocaVaultStatus,
  JocaVaultVersionChange,
  EnvironmentId,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import { pedidoDoAviso } from "@t3tools/shared/jocaAvisos";
import { msg } from "gt-i18n";

export type JocaVaultOutcome<A> =
  | { readonly _tag: "Success"; readonly value: A }
  | { readonly _tag: "Failure"; readonly error: string };

/** Asks for a challenge, has this device sign it after biometrics, and runs the action with it. */
export async function withOwnerProof<A>(input: {
  readonly action: JocaVaultProofAction;
  readonly target: string;
  readonly challenge: (input: {
    readonly action: JocaVaultProofAction;
    readonly target: string;
  }) => Promise<JocaVaultOutcome<JocaVaultChallenge>>;
  readonly sign: (
    challenge: string,
  ) => Promise<
    | { readonly ok: true; readonly proof: JocaApprovalProof }
    | { readonly ok: false; readonly error: string }
  >;
  readonly run: (proof: JocaVaultProof) => Promise<JocaVaultOutcome<A>>;
}): Promise<JocaVaultOutcome<A>> {
  const asked = await input.challenge({ action: input.action, target: input.target });
  if (asked._tag === "Failure") return asked;
  const signed = await input.sign(asked.value.challenge);
  if (!signed.ok) return { _tag: "Failure", error: signed.error };
  return input.run({ challengeId: asked.value.challengeId, ...signed.proof });
}

/** The wait of one chat for the vault's machine, from the notices of the chat's own server. */
export function vaultWaitOf(
  notices: ReadonlyArray<JocaNotice> | undefined,
  threadId: ThreadId,
): { readonly id: string; readonly seen: string; readonly machine: string } | null {
  for (const notice of notices ?? []) {
    const { id, status, action } = notice;
    if (status === "open" && action?.type === "vaultWait" && action.threadId === threadId)
      return { id, seen: pedidoDoAviso(notice), machine: action.machine };
  }
  return null;
}

/** Changes when the server has a new list of passwords to change: a reason to read it again. */
export const vaultChangesKey = (notices: ReadonlyArray<JocaNotice> | undefined): string =>
  (notices ?? [])
    .flatMap(({ createdAt, id }) => (id.startsWith("cofre-trocas:") ? [`${id} ${createdAt}`] : []))
    .join("\n");

export function vaultChangesByMachine(status: Pick<JocaVaultStatus, "toChange"> | null) {
  const machines = new Map<string, Array<JocaVaultChange>>();
  for (const change of status?.toChange ?? []) {
    const changes = machines.get(change.machine);
    if (changes === undefined) machines.set(change.machine, [change]);
    else changes.push(change);
  }
  return [...machines].map(([machine, changes]) => ({
    machine,
    changes,
    left: changes.filter(({ done }) => !done).length,
    byName: changes.some(({ byName }) => byName === true),
  }));
}

/** Null: both changed last at the same moment. */
export const newerVaultCopy = ({
  here,
  there,
}: NonNullable<JocaVaultStatus["twin"]>): "here" | "there" | null => {
  const ahead = Date.parse(here.changedAt) - Date.parse(there.changedAt);
  return ahead === 0 ? null : ahead > 0 ? "here" : "there";
};

const JOCA_MOVE_NEEDS_BOTH = msg(
  "Connect this app to the other machine too, so it knows this vault is coming.",
);

/**
 * The owner tells the destination which vault is coming, then the vault machine sends it. A destination
 * that cannot be told still gets asked: it accepts by itself when it already uses this vault.
 */
export async function moveVault(input: {
  readonly from: Pick<JocaVaultStatus, "machineKey">;
  readonly vaultId: string;
  /** 32 random bytes: the id of the move is what the destination waits for. */
  readonly random: Uint8Array;
  readonly say: (message: string) => string;
  readonly expect: (order: JocaVaultMoveExpectInput) => Promise<JocaVaultOutcome<unknown>>;
  readonly move: (moveId: string) => Promise<JocaVaultOutcome<JocaVaultStatus>>;
}): Promise<JocaVaultOutcome<JocaVaultStatus>> {
  const moveId = Array.from(input.random, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const fromKey = input.from.machineKey;
  const told =
    fromKey === undefined ? null : await input.expect({ moveId, vaultId: input.vaultId, fromKey });
  const moved = await input.move(moveId);
  if (moved._tag === "Success" || told?._tag === "Success") return moved;
  return { _tag: "Failure", error: `${moved.error} ${input.say(JOCA_MOVE_NEEDS_BOTH)}` };
}

export const JOCA_BACKUP_ERRORS: Readonly<Record<JocaBackupErrorCode, string>> = {
  noPhrase: msg("Create the recovery phrase first."),
  vaultUnavailable: msg("The vault machine did not answer."),
  noDestination: msg("Choose where to keep the backups."),
  destination: msg("The chosen place can’t be used. Check that the disk or the machine is on."),
  space: msg("There isn’t enough free space."),
  phrase: msg("This phrase does not open the backup."),
  damaged: msg("This backup is damaged or was changed. Nothing was restored."),
  newerVersion: msg("This backup comes from a newer version. Update the app first."),
  conflict: msg("Something here would be replaced."),
  interrupted: msg("It was cut short. Try again."),
  failed: msg("Something went wrong half way. Nothing changed here."),
};

/**
 * The machines with a restored backup waiting for a restart. One that is off may have restarted since
 * its last word, so only connected ones count.
 */
export const restoresWaiting = (
  configs: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "environment" | "jocaRestorePending">>,
  connected: ReadonlyArray<EnvironmentId>,
) =>
  [...configs].flatMap(([environmentId, { environment, jocaRestorePending }]) =>
    jocaRestorePending === undefined || !connected.includes(environmentId)
      ? []
      : [{ environmentId, environment, keptIn: jocaRestorePending.keptIn }],
  );

const LATE_MS = 48 * 60 * 60 * 1000;

export type JocaBackupHealth = "off" | "running" | "failed" | "never" | "late" | "good";

/** `late`: daily copies are on and the last good one is over two days old. */
export function backupHealth(status: JocaBackupStatus, nowMs: number): JocaBackupHealth {
  if (status.run?.state === "running") return "running";
  if (status.destination === null) return "off";
  if (status.run?.state === "failed") return "failed";
  if (status.lastSuccessAt === null) return "never";
  return status.daily && nowMs - Date.parse(status.lastSuccessAt) > LATE_MS ? "late" : "good";
}

/** Something moving would take along. An empty vault only changes its pointer. */
export const vaultHasContent = (status: JocaVaultStatus): boolean =>
  status.logins > 0 ||
  status.cards > 0 ||
  (status.items ?? 0) > 0 ||
  status.recovery?.state === "ready";

export const JOCA_ITEM_KINDS: ReadonlyArray<{
  readonly kind: JocaVaultItemKind;
  readonly label: string;
  /** What to type; none for personal details, which have their own fields. */
  readonly secret: string | null;
}> = [
  { kind: "totp", label: msg("Two-step code"), secret: msg("Setup key or otpauth link") },
  { kind: "pin", label: msg("PIN"), secret: msg("PIN") },
  { kind: "apiKey", label: msg("API key"), secret: msg("Key") },
  { kind: "personal", label: msg("Personal details"), secret: null },
];

export const JOCA_PERSONAL_FIELDS: ReadonlyArray<{
  readonly field: JocaPersonalField;
  readonly label: string;
}> = [
  { field: "name", label: msg("Full name") },
  { field: "email", label: msg("Email") },
  { field: "phone", label: msg("Phone number") },
  { field: "nif", label: msg("Tax number (NIF)") },
  { field: "address", label: msg("Home address") },
  { field: "postalCode", label: msg("Postal code") },
  { field: "city", label: msg("City") },
  { field: "country", label: msg("Country") },
];

export const vaultChangeKind = (kind: JocaVaultChange["kind"]): string =>
  kind === "login"
    ? msg("Password")
    : kind === "card"
      ? msg("Card")
      : JOCA_ITEM_KINDS.find((item) => item.kind === kind)!.label;

/** Why a line of an imported file stayed out, whole or in part. */
export const JOCA_IMPORT_SKIPS: Readonly<Record<JocaVaultImportSkipReason, string>> = {
  noSite: msg("No website address."),
  app: msg("It is for an app, not a website."),
  noPassword: msg("No password."),
  tooLong: msg("The user or password is too long."),
  secureNote: msg("A loose note: the vault does not keep those."),
  card: msg("A card: cards are not imported from a file."),
  identity: msg("An identity: it is not imported from a file."),
  code: msg("The password came in, but the two-step code could not be read."),
  noteTooLong: msg("The password came in, without its note: it is too long."),
  extraSites: msg("It came in with five addresses; the others were left out."),
  extraColumns: msg(
    "Not imported: it has more columns than the header, so something would be cut.",
  ),
  brokenQuotes: msg("Not imported: a quote is out of place, so it would be read wrong."),
};

export const JOCA_IMPORT_UNREADABLE: Readonly<Record<JocaVaultImportUnreadableReason, string>> = {
  empty: msg("The file is empty."),
  format: msg("This is not a password file: it needs columns for the site and the password."),
  zip: msg("This is Safari’s ZIP. Open it and pick the Passwords.csv file inside."),
  json: msg("This is a JSON file. Export again and choose CSV."),
  cut: msg("The file is cut: a quote opens and never closes. Export it again."),
  tooBig: msg("The file is too big. With the vault on another machine, import it there."),
};

export const JOCA_IMPORT_FORMATS: Readonly<
  Record<Extract<JocaVaultImportPlan, { readonly status: "ready" }>["format"], string>
> = {
  chrome: msg("Read as a Chrome, Edge or Brave file."),
  firefox: msg("Read as a Firefox file."),
  safari: msg("Read as a Safari or Apple Passwords file."),
  bitwarden: msg("Read as a Bitwarden file. Its CSV never brings cards or identities."),
  other: msg("Read as a password file."),
  aside: msg("What is missing comes back. Where the two differ, you choose."),
};

export const JOCA_VERSION_CHANGES: Readonly<Record<JocaVaultVersionChange, string>> = {
  password: msg("the password"),
  username: msg("the user"),
  note: msg("the note"),
  name: msg("the name"),
  sites: msg("the sites"),
  value: msg("the value"),
};

export const JOCA_ENTRY_KINDS: Readonly<Record<JocaVaultEntryKind, string>> = {
  login: msg("Password"),
  totp: msg("Two-step code"),
  pin: msg("PIN"),
  apiKey: msg("API key"),
  personal: msg("Personal details"),
  card: msg("Card"),
};

// Importing, editing and restoring change what other parts of the same screen show.
const contentReaders = new Set<() => void>();
export const vaultContentsChanged = () => {
  for (const read of contentReaders) read();
};
/** Reads now and again after each change; returns how to stop. */
export const readVaultContents = (read: () => void) => {
  contentReaders.add(read);
  read();
  return () => void contentReaders.delete(read);
};

/** "loja.pt, https://banco.pt" as the list the server checks. */
export const sitesWritten = (text: string): ReadonlyArray<string> =>
  text.split(/[\s,;]+/).filter((site) => site !== "");

const SECTIONS: Readonly<Record<string, string>> = {
  cofre: msg("Vault"),
  conversas: msg("Conversations"),
  assistentes: msg("Assistants"),
};
/** `null` for a section of an area this app does not name. */
export const backupSectionLabel = (id: string): string | null => SECTIONS[id] ?? null;
