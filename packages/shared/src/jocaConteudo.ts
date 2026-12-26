import type { JocaPreviewKind } from "@t3tools/contracts";

import {
  EPUB_PREVIEW_PATH,
  epubPreviewRequest,
  epubPreviewUrl,
  filePreviewKind,
  officePreviewKind,
} from "./filePreview.ts";
import { isLocalLoopbackHost } from "./hostClassification.ts";

export function jocaPreviewKind(file: {
  readonly name: string;
  readonly mimeType?: string;
}): JocaPreviewKind {
  if (officePreviewKind(file) !== null) return "office";
  const kind = filePreviewKind(file);
  switch (kind) {
    case "pdf":
    case "html":
    case "image":
    case "video":
    case "audio":
    case "archive":
      return kind;
    default:
      return "file";
  }
}

/** Files whose content the chat shows under their name. Pictures, video and sound already are. */
export function showsInConversation(kind: JocaPreviewKind): boolean {
  return kind === "pdf" || kind === "office" || kind === "archive" || kind === "html";
}

export interface JocaDocumentPreviewRequest {
  readonly src: string;
  readonly name: string;
  readonly mimeType: string;
}

/** Read by the page at `epub-preview.html`; only this server's own signed files are accepted. */
export function jocaDocumentPreviewRequest(url: URL): JocaDocumentPreviewRequest | null {
  const request = epubPreviewRequest(url);
  const mimeType = new URLSearchParams(url.hash.slice(1)).get("type")?.slice(0, 100) ?? "";
  return request && { ...request, mimeType };
}

/**
 * What a browser tab loads for a signed file. A browser cannot draw Office files or archives, so
 * those go through the app's own viewer page. Null when the address is not a signed file.
 */
export function jocaBrowserPreviewUrl(input: {
  readonly assetUrl: string;
  readonly kind: JocaPreviewKind;
  readonly name: string;
  readonly mimeType: string;
  readonly atMs?: number | undefined;
}): string | null {
  const viewerUrl = epubPreviewUrl(input.assetUrl, input.name);
  if (viewerUrl === null) return null;
  if (input.kind === "office" || input.kind === "archive") {
    return `${viewerUrl}&${new URLSearchParams({ type: input.mimeType })}`;
  }
  const asset = new URL(input.assetUrl);
  if ((input.kind === "video" || input.kind === "audio") && input.atMs) {
    asset.hash = `t=${input.atMs / 1000}`;
  }
  return asset.href;
}

/** The app's own address, or the same port on this computer under its other names. */
function isAppOrigin(url: URL, appUrl: string | null): boolean {
  const app = appUrl === null ? null : URL.parse(appUrl);
  if (!app) return false;
  return (
    url.origin === app.origin ||
    (url.protocol === app.protocol &&
      url.port === app.port &&
      isLocalLoopbackHost(url.hostname) &&
      isLocalLoopbackHost(app.hostname))
  );
}

/**
 * What an address bar shows: a file open in the app's viewer page goes by its name. The server's
 * browser drops the part of the address that holds it, so the page's title stands in. Any site can
 * have a page at that path and pick both, so only the app's own address (`appUrl`) is replaced.
 */
export function jocaPreviewLabel(address: string, title: string, appUrl: string | null): string {
  if (!address.includes(EPUB_PREVIEW_PATH)) return address;
  const url = URL.parse(address);
  if (url?.pathname !== EPUB_PREVIEW_PATH || !isAppOrigin(url, appUrl)) return address;
  return epubPreviewRequest(url)?.name || title || address;
}

export interface JocaTimedText {
  readonly atMs: number;
  readonly text: string;
}

export function sortedVideoMoments<T extends JocaTimedText>(
  moments: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return moments
    .filter((moment) => moment.atMs >= 0 && moment.text.trim().length > 0)
    .sort((left, right) => left.atMs - right.atMs);
}

/** The sentence being said at a time, in sorted moments; -1 before the first. */
export function activeVideoMomentIndex(
  moments: ReadonlyArray<JocaTimedText>,
  currentMs: number,
): number {
  return moments.findLastIndex((moment) => moment.atMs <= currentMs);
}
