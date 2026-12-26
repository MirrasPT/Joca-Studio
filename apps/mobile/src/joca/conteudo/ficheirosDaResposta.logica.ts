import type { JocaPreviewKind, JocaPreviewResourceRef } from "@t3tools/contracts";
import { filesShownLater } from "@t3tools/client-runtime/state/joca-conteudo";
import { jocaPreviewKind, showsInConversation } from "@t3tools/shared/jocaConteudo";
import { extractMarkdownLinkHrefs } from "@t3tools/shared/markdownLinks";
import { isAbsolutePath } from "@t3tools/shared/path";

import {
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../../features/files/filePath";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";

export interface AnswerFile {
  readonly href: string;
  readonly name: string;
  readonly kind: JocaPreviewKind;
  readonly resourceRef: JocaPreviewResourceRef;
}

/** The documents, archives and pages a reply links to, once each. */
export function filesInAnswer(
  text: string,
  workspaceRoot: string | null | undefined,
): ReadonlyArray<AnswerFile> {
  const files = new Map<string, AnswerFile>();
  for (const href of extractMarkdownLinkHrefs(text)) {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") continue;
    const name = link.path.split(/[\\/]/).at(-1) ?? "";
    const kind = jocaPreviewKind({ name });
    if (!showsInConversation(kind)) continue;
    const relative = resolveWorkspaceRelativeFilePath(workspaceRoot, link.path);
    const path = relative ?? resolveFileLinkPath(workspaceRoot, link.path);
    if (path === null || files.has(path)) continue;
    const _tag = relative === null ? "media-file" : "workspace-file";
    files.set(path, { href: link.href, name, kind, resourceRef: { _tag, path } });
  }
  return [...files.values()];
}

/** A match comes relative to the thread's folder, or absolute when it is outside it. */
export const refForMatch = (path: string): JocaPreviewResourceRef => ({
  _tag: isAbsolutePath(path) ? "media-file" : "workspace-file",
  path,
});

interface AnswerMessage {
  readonly id: string;
  readonly role?: string;
  readonly streaming?: boolean;
  readonly text: string;
}

export const answerFilePath = (file: AnswerFile): string =>
  file.resourceRef._tag === "attachment" ? file.href : file.resourceRef.path;

const pathsByAnswer = new WeakMap<
  AnswerMessage,
  { readonly root: string | null | undefined; readonly paths: ReadonlyArray<string> }
>();

/** Which files of each reply a later one shows again. */
export function answersShownLater(
  feed: ReadonlyArray<{ readonly type: string; readonly message?: AnswerMessage }>,
  workspaceRoot: string | null | undefined,
): ReadonlySet<string> {
  return filesShownLater(
    feed.flatMap(({ type, message }) => {
      if (type !== "message" || message?.role !== "assistant" || message.streaming) return [];
      let known = pathsByAnswer.get(message);
      if (known === undefined || known.root !== workspaceRoot) {
        const paths = filesInAnswer(message.text, workspaceRoot).map(answerFilePath);
        known = { root: workspaceRoot, paths };
        pathsByAnswer.set(message, known);
      }
      return [{ id: message.id, files: known.paths }];
    }),
  );
}
