// Joca Studio — os textos das listas partilhadas com a web (`state/joca-cofre`), escritos aqui à letra para o
// telemóvel os traduzir.
import type {
  JocaBackupErrorCode,
  JocaPersonalField,
  JocaVaultImportPlan,
  JocaVaultImportSkipReason,
  JocaVaultImportUnreadableReason,
  JocaVaultItemKind,
  JocaVaultVersionChange,
  JocaVaultVersionedEntry,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

export const TIPOS: Readonly<
  Record<JocaVaultItemKind, { readonly nome: string; readonly segredo: string | null }>
> = {
  totp: { nome: msg("Two-step code"), segredo: msg("Setup key or otpauth link") },
  pin: { nome: msg("PIN"), segredo: msg("PIN") },
  apiKey: { nome: msg("API key"), segredo: msg("Key") },
  personal: { nome: msg("Personal details"), segredo: null },
};

export const CAMPOS: Readonly<Record<JocaPersonalField, string>> = {
  name: msg("Full name"),
  email: msg("Email"),
  phone: msg("Phone number"),
  nif: msg("Tax number (NIF)"),
  address: msg("Home address"),
  postalCode: msg("Postal code"),
  city: msg("City"),
  country: msg("Country"),
};

export const ERROS_DA_COPIA: Readonly<Record<JocaBackupErrorCode, string>> = {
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

export const SALTADAS: Readonly<Record<JocaVaultImportSkipReason, string>> = {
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

export const NAO_LIDO: Readonly<Record<JocaVaultImportUnreadableReason, string>> = {
  empty: msg("The file is empty."),
  format: msg("This is not a password file: it needs columns for the site and the password."),
  zip: msg("This is Safari’s ZIP. Open it and pick the Passwords.csv file inside."),
  json: msg("This is a JSON file. Export again and choose CSV."),
  cut: msg("The file is cut: a quote opens and never closes. Export it again."),
  tooBig: msg("The file is too big. With the vault on another machine, import it there."),
};

export const FORMATOS: Readonly<
  Record<Extract<JocaVaultImportPlan, { readonly status: "ready" }>["format"], string>
> = {
  chrome: msg("Read as a Chrome, Edge or Brave file."),
  firefox: msg("Read as a Firefox file."),
  safari: msg("Read as a Safari or Apple Passwords file."),
  bitwarden: msg("Read as a Bitwarden file. Its CSV never brings cards or identities."),
  other: msg("Read as a password file."),
  aside: msg("What is missing comes back. Where the two differ, you choose."),
};

export const MUDANCAS: Readonly<Record<JocaVaultVersionChange, string>> = {
  password: msg("the password"),
  username: msg("the user"),
  note: msg("the note"),
  name: msg("the name"),
  sites: msg("the sites"),
  value: msg("the value"),
};

export const TIPOS_DE_ENTRADA: Readonly<Record<JocaVaultVersionedEntry["kind"], string>> = {
  login: msg("Password"),
  totp: msg("Two-step code"),
  pin: msg("PIN"),
  apiKey: msg("API key"),
  personal: msg("Personal details"),
  card: msg("Card"),
};

const SECCOES: Readonly<Record<string, string>> = {
  cofre: msg("Vault"),
  conversas: msg("Conversations"),
  assistentes: msg("Assistants"),
};
/** `null` for a section of an area this app does not name. */
export const nomeDaSeccao = (id: string): string | null => SECCOES[id] ?? null;
