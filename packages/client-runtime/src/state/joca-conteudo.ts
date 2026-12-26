/** What the web and the phone share to show a file inside a conversation. */
import { JocaPreviewResolveError, type JocaPreviewResolveResult } from "@t3tools/contracts";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import * as Schema from "effect/Schema";

export interface ShownPreview {
  readonly key: string;
  readonly url: string;
  readonly file: JocaPreviewResolveResult;
}

/**
 * Which address a card keeps on screen. Every answer signs a new address, and following it would
 * reload the page and lose what the person wrote there. So the first one stays until the file
 * itself changes, or until a viewer could not load it (`refusedUrl`).
 */
export function keepShownPreview(
  shown: ShownPreview | null,
  key: string,
  answer: Omit<ShownPreview, "key"> | null,
  refusedUrl: string | null,
): ShownPreview | null {
  const kept = shown?.key === key ? shown : null;
  if (answer === null) return kept;
  if (
    kept !== null &&
    kept.file.revision === answer.file.revision &&
    (kept.url !== refusedUrl || answer.url === refusedUrl)
  ) {
    return kept;
  }
  return { key, ...answer };
}

const isResolveError = Schema.is(JocaPreviewResolveError);

/**
 * Why the server will not show the file. Null while it only could not be reached or could not
 * tell, when a card keeps what it shows.
 */
export const previewRefusal = (failure: unknown) =>
  isResolveError(failure) && failure.reason !== "unavailable" ? failure.reason : null;

/** A file a card found somewhere else than its answer wrote; a null path is nowhere. */
export interface FoundElsewhere {
  /** The workspace revision it was found under. A later one asks for the written path again. */
  readonly revision: string | null | undefined;
  readonly path: string | null;
}

/** What a card shows instead of the written path; undefined for the written path itself. */
export const foundUnder = (
  found: FoundElsewhere | null,
  revision: string | null | undefined,
): string | null | undefined =>
  found !== null && found.revision === revision ? found.path : undefined;

const shownAsWritten = new Set<string>();
/** Once the written file has been shown, no card of it may show another one in its place. */
export const rememberShownAsWritten = (key: string): void => {
  shownAsWritten.add(key);
};
export const wasShownAsWritten = (key: string): boolean => shownAsWritten.has(key);

const folderOf = (path: string) =>
  path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));

/** The folder a card names when the file it shows is not in the folder its answer wrote. */
export function elsewhereFolder(
  match: string | null | undefined,
  written: string,
  workspaceRoot: string | null | undefined,
): string | null {
  if (!match) return null;
  const full = (path: string) =>
    workspaceRoot ? resolveWorkspaceFilePath(path, workspaceRoot) : path;
  const folder = folderOf(full(match));
  const same = folder.replaceAll("\\", "/") === folderOf(full(written)).replaceAll("\\", "/");
  return same || folder === "" ? null : folder;
}

/** How many files an answer shows before "Show more". */
export const JOCA_FILES_SHOWN_AT_FIRST = 2;

export const shownLaterKey = (messageId: string, file: string) => JSON.stringify([messageId, file]);

/**
 * The files of each message that a later one shows again, so only there does a preview stay open.
 * A file the later message keeps behind "Show more" is not shown there.
 */
export function filesShownLater(
  messages: ReadonlyArray<{ readonly id: string; readonly files: ReadonlyArray<string> }>,
): ReadonlySet<string> {
  const shown = new Set<string>();
  const shownLater = new Set<string>();
  // Hermes has no `toReversed`.
  for (const { id, files } of [...messages].reverse()) {
    for (const file of files) if (shown.has(file)) shownLater.add(shownLaterKey(id, file));
    for (const file of files.slice(0, JOCA_FILES_SHOWN_AT_FIRST)) shown.add(file);
  }
  return shownLater;
}

/** Addresses signed with less life than this left are asked for again before a tab opens them. */
export const MIN_SIGNED_URL_LIFE_MS = 5 * 60_000;
