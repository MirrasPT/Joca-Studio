import type { JocaPreviewKind, JocaPreviewResourceRef } from "@t3tools/contracts";
import { filesShownLater } from "@t3tools/client-runtime/state/joca-conteudo";
import { jocaPreviewKind, showsInConversation } from "@t3tools/shared/jocaConteudo";
import { extractMarkdownLinkHrefs } from "@t3tools/shared/markdownLinks";
import { isAbsolutePath } from "@t3tools/shared/path";

import {
  type MarkdownFileLinkMeta,
  normalizeMarkdownLinkHrefKey,
  resolveMarkdownFileLinkMeta,
} from "~/markdown-links";

export interface AnswerFile {
  readonly path: string;
  readonly name: string;
  readonly kind: JocaPreviewKind;
  readonly resourceRef: JocaPreviewResourceRef;
  readonly link: MarkdownFileLinkMeta;
}

/** A match comes relative to the thread's folder, or absolute when it is outside it. */
export const refForMatch = (path: string): JocaPreviewResourceRef => ({
  _tag: isAbsolutePath(path) ? "media-file" : "workspace-file",
  path,
});

/** The documents, archives and pages a message links to, once each. */
export function filesInAnswer(text: string, cwd: string | undefined): ReadonlyArray<AnswerFile> {
  const files = new Map<string, AnswerFile>();
  for (const href of extractMarkdownLinkHrefs(text)) {
    const meta = resolveMarkdownFileLinkMeta(normalizeMarkdownLinkHrefKey(href), cwd);
    if (!meta || files.has(meta.filePath)) continue;
    const kind = jocaPreviewKind({ name: meta.basename });
    if (!showsInConversation(kind)) continue;
    files.set(meta.filePath, {
      path: meta.filePath,
      name: meta.basename,
      kind,
      resourceRef: {
        _tag: meta.workspaceRelativePath === null ? "media-file" : "workspace-file",
        path: meta.filePath,
      },
      link: meta,
    });
  }
  return [...files.values()];
}

type MessageRow =
  | { readonly kind: "message"; readonly id: string; readonly message: AnswerMessage }
  | { readonly kind: "sent-message"; readonly id: string; readonly text: string };
interface AnswerMessage {
  readonly role: string;
  readonly streaming: boolean;
  readonly text: string;
}

const pathsByAnswer = new WeakMap<object, { readonly cwd: string | undefined; paths: string[] }>();

function answerPaths(answer: { readonly text: string }, cwd: string | undefined) {
  const known = pathsByAnswer.get(answer);
  if (known && known.cwd === cwd) return known.paths;
  const paths = filesInAnswer(answer.text, cwd).map((file) => file.path);
  pathsByAnswer.set(answer, { cwd, paths });
  return paths;
}

const isAnswerRow = (row: { readonly kind: string }): row is MessageRow =>
  row.kind === "message" || row.kind === "sent-message";

/** Which files of each row a later answer shows again. */
export function answersShownLater(
  rows: ReadonlyArray<{ readonly kind: string; readonly id: string }>,
  cwd: string | undefined,
): ReadonlySet<string> {
  return filesShownLater(
    rows.flatMap((row) => {
      if (!isAnswerRow(row)) return [];
      if (row.kind === "sent-message") return [{ id: row.id, files: answerPaths(row, cwd) }];
      const { message } = row;
      return message.role === "assistant" && !message.streaming
        ? [{ id: row.id, files: answerPaths(message, cwd) }]
        : [];
    }),
  );
}
