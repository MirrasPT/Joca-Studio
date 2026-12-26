import {
  EnvironmentAuthorizationError,
  JocaFilesError,
  type JocaFilePlaceId,
  type JocaFileResourceRef,
  type JocaFileRootInfo,
  type JocaFilesListResult,
  type JocaFilesSortBy,
} from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import * as Schema from "effect/Schema";

import { texts } from "../../joca/textos/ficheiros.ts";

const PHRASES = {
  files: "Files",
  project: "This project",
  places: "Folders",
  drives: "Drives",
  machines: "Machines",
  assistantsComputer: "Assistants' computer",
  desktop: "Desktop folder",
  downloads: "Downloads",
  documents: "Documents",
  notReady: "Not ready yet",
  offline: "Not connected",
  back: "Go back",
  forward: "Go forward",
  up: "Go up one folder",
  refresh: "Refresh files",
  filter: "Filter this folder",
  iconView: "Icon view",
  listView: "List view",
  treeView: "Tree view",
  name: "Name",
  date: "Date modified",
  size: "File size",
  newFolder: "New folder",
  newFile: "New file",
  rename: "Rename",
  copy: "Copy",
  cut: "Cut",
  paste: "Paste",
  openFolder: "Open folder",
  openBesideChat: "Open beside the chat",
  sendToChat: "Send to chat",
  copyPath: "Copy path",
  trash: "Move to Recycle Bin",
  trashExplanation: "You can restore it from the computer's Recycle Bin.",
  cancel: "Cancel",
  save: "Save",
  allow: "Allow access",
  stopAccess: "Stop access",
  emptyFolder: "This folder is empty.",
  loading: "Loading files…",
  retry: "Try again",
  loadMore: "Load more",
  showHidden: "Show hidden files",
  hideHidden: "Hide hidden files",
  noDate: "No date",
  otherMachinePaste: "Files cannot be pasted on another machine yet.",
  otherMachineOpen: "Files on another machine open only in a chat on that machine.",
  copiedInstead: "No open chat. The file reference was copied.",
  noPermission: "This connection does not have permission for that.",
  unknownError: "Something went wrong. Try again.",
  "unauthorized-root": "This folder has not been allowed yet.",
  "path-escape": "This item is protected and cannot be opened or changed here.",
  "invalid-name": "That name cannot be used.",
  "name-too-long": "That name is too long. Choose a shorter one.",
  "not-found": "This item no longer exists.",
  "not-directory": "This is not a folder.",
  conflict: "An item with that name already exists here.",
  "into-itself": "A folder cannot go inside itself.",
  "confirmation-required": "Confirm before moving this to the Recycle Bin.",
  "read-only": "This location is read-only.",
  "trash-failed": "It could not be moved to the Recycle Bin. Nothing was erased.",
  timeout: "The computer took too long to answer.",
  "virtual-unavailable": "The assistants' computer is not ready yet.",
  io: "The computer could not finish this. The file may be in use.",
  "trash-unsupported": "This drive's Recycle Bin does not accept this file. Nothing was erased.",
  "trash-denied":
    "This item is locked, or you do not have permission to remove it. Nothing was erased.",
  "app-data": "This is Joca Studio's own data.",
  "source-kept":
    "Everything was copied. The original stayed: a file is open in another program, or it cannot be removed.",
  "source-denied":
    "Everything was copied. The original stayed because you do not have permission to remove it.",
  "source-incomplete": "Everything was copied, but part of the original is gone.",
  "source-changed":
    "Something changed during the copy. Nothing was lost: the original stayed, beside an older copy.",
  dropFromOutside: "Files from outside this list cannot be dropped here yet. Nothing changed.",
  disconnected: "The connection to this machine dropped. Try again.",
  outdated: "This machine has an earlier version. Update Joca Studio there to see its files.",
  tooManyForDate: "This folder has too many files to sort by date.",
  tooManyForSize: "This folder has too many files to sort by size.",
} as const;

const PATTERNS = {
  trashOne: 'Move "{0}" to the Recycle Bin?',
  trashMany: "Move {0} items to the Recycle Bin?",
  allowQuestion: 'Allow access to "{0}"?',
  allowExplanation:
    "{0} is outside this project. Only connections that can change settings will see it, not assistants.",
  itemCount: "{0} of {1} items",
  sentToChat: '"{0}" sent to the chat',
  fileOnMachine: "{0} (on {1})",
  machineNote: "Machine: {0}",
  sourceChanged:
    'Nothing was lost, but something changed during the copy. The original, with the changes, is in "{0}". The copy made before them is in "{1}".',
  sourceIncomplete: 'The original is incomplete. The whole copy is in "{0}".',
  connectionDropped:
    "The connection dropped. {0} of {1} items were left to do. Check the folder before trying again.",
} as const;

export type JocaFilesLocale = "pt-PT" | "en";

type Copy = { readonly [Key in keyof typeof PHRASES]: string } & {
  readonly [Key in keyof typeof PATTERNS]: (...values: ReadonlyArray<string | number>) => string;
} & {
  /** Goes into file names: "notes (copy).txt". */
  readonly copyWord: string;
};
export type JocaFilesCopy = Copy;

function buildCopy(locale: JocaFilesLocale): JocaFilesCopy {
  const { exatas, padroes } = locale === "pt-PT" ? texts : { exatas: {}, padroes: {} };
  const phrases = Object.entries(PHRASES).map(([key, text]) => [key, exatas[text] ?? text]);
  const patterns = Object.entries(PATTERNS).map(([key, text]) => {
    const pattern = padroes[text] ?? text;
    return [
      key,
      (...values: ReadonlyArray<string | number>) =>
        pattern.replace(/\{(\d)\}/g, (_, index) => String(values[Number(index)])),
    ];
  });
  return {
    ...(Object.fromEntries([...phrases, ...patterns]) as JocaFilesCopy),
    copyWord: locale === "pt-PT" ? "cópia" : "copy",
  };
}

const COPY = { en: buildCopy("en"), "pt-PT": buildCopy("pt-PT") };

/** Already translated: native menus and alerts are outside what the web layer translates. */
export const jocaFilesCopy = (locale: string | undefined): JocaFilesCopy =>
  locale?.toLowerCase().startsWith("pt") ? COPY["pt-PT"] : COPY.en;

const isJocaFilesError = Schema.is(JocaFilesError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

/** The machine did not answer the request at all. */
export class JocaFilesUnreachableError extends Schema.TaggedError<JocaFilesUnreachableError>()(
  "JocaFilesUnreachableError",
  { reason: Schema.Literals(["disconnected", "outdated"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return PHRASES[this.reason];
  }
}

export const isJocaFilesUnreachable = Schema.is(JocaFilesUnreachableError);

export function jocaFilesErrorText(cause: unknown, copy: JocaFilesCopy): string {
  if (isJocaFilesUnreachable(cause)) return copy[cause.reason];
  if (isJocaFilesError(cause)) {
    if (cause.kept === undefined) return copy[cause.reason];
    return cause.reason === "source-incomplete"
      ? copy.sourceIncomplete(cause.kept.copy)
      : copy.sourceChanged(cause.kept.original, cause.kept.copy);
  }
  return isAuthorizationError(cause) ? copy.noPermission : copy.unknownError;
}

/** Why the changes of `runJocaFileChanges` did not all finish. */
export function jocaFilesChangesErrorText(
  result: { readonly failure: unknown; readonly pending: number },
  total: number,
  copy: JocaFilesCopy,
): string {
  const { failure, pending } = result;
  return isJocaFilesUnreachable(failure) && failure.reason === "disconnected"
    ? copy.connectionDropped(pending, total)
    : jocaFilesErrorText(failure, copy);
}

/** Null while the folder is in the order that was asked for. */
export function jocaFilesOrderNotice(
  listing: JocaFilesListResult | null,
  sortBy: JocaFilesSortBy,
  copy: JocaFilesCopy,
): string | null {
  if (listing?.sortedBy === undefined) return null;
  return sortBy === "size" ? copy.tooManyForSize : copy.tooManyForDate;
}

export function jocaFilesRootLabel(
  root: Pick<JocaFileRootInfo, "kind" | "label"> & {
    readonly placeId?: JocaFilePlaceId | undefined;
  },
  copy: JocaFilesCopy,
): string {
  if (root.kind === "virtual") return copy.assistantsComputer;
  return root.placeId === undefined ? root.label : copy[root.placeId];
}

export function formatJocaFileSize(bytes: number | null, locale: string | undefined): string {
  if (bytes === null) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit > 0 && value < 10 ? 1 : 0;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[unit]}`;
}

export function formatJocaFileDate(
  modifiedAtMs: number | null,
  locale: string | undefined,
): string {
  if (modifiedAtMs === null) return "";
  return new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
    modifiedAtMs,
  );
}

export function joinJocaFilesPath(folder: string, name: string): string {
  // A `\` in a path that starts with `/` is part of a folder's name.
  const separator = !folder.startsWith("/") && folder.includes("\\") ? "\\" : "/";
  return folder.endsWith(separator) ? `${folder}${name}` : `${folder}${separator}${name}`;
}

/** What the composer receives. Another machine's path is never written as a local file link. */
export function jocaFileChatReference(input: {
  readonly resourceRef: JocaFileResourceRef;
  readonly displayPath: string;
  /** Set when the file is not on the chat's machine. */
  readonly otherMachine: string | null;
  readonly copy: JocaFilesCopy;
}): string {
  if (input.otherMachine !== null) {
    return input.copy.fileOnMachine(input.displayPath, input.otherMachine);
  }
  return serializeComposerFileLink(
    input.resourceRef.rootRef.kind === "project" ? input.resourceRef.path : input.displayPath,
  );
}
