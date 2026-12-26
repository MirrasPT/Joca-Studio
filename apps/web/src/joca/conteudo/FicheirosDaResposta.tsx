import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  elsewhereFolder,
  type FoundElsewhere,
  foundUnder,
  JOCA_FILES_SHOWN_AT_FIRST,
  rememberShownAsWritten,
  shownLaterKey,
  wasShownAsWritten,
} from "@t3tools/client-runtime/state/joca-conteudo";
import type { AgentDirectoryGroup } from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT } from "gt-react";
import { createContext, type ReactNode, use, useRef, useState } from "react";

import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import {
  resolvePanelFilePath,
  WorkspaceMutationIdContext,
} from "~/components/chat/ChatMarkdownMedia";
import { useWorkspaceFileMatch } from "~/components/chat/useWorkspaceFileMatch";
import { Button } from "~/components/ui/button";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useTheme } from "~/hooks/useTheme";
import { useRightPanelStore } from "~/rightPanelStore";
import { textDirection } from "~/textDirection";

import {
  openInJocaBrowser,
  reportOpenFailure,
  useCanOpenInJocaBrowser,
  useCanReadPreviews,
} from "./abrir";
import { JocaBrowserButton } from "./BotaoBrowser";
import {
  type AnswerFile,
  answersShownLater,
  filesInAnswer,
  refForMatch,
} from "./ficheirosDaResposta.logica";
import { JocaPreviewBody } from "./Previa";

const ShownLaterContext = createContext<ReadonlySet<string>>(new Set());

/** Tells each answer below which of its files a later answer shows again. */
export function JocaAnswerRows(props: {
  readonly rows: Parameters<typeof answersShownLater>[0];
  readonly cwd: string | undefined;
  readonly children: ReactNode;
}) {
  const [shownLater, setShownLater] = useState<ReadonlySet<string>>(new Set());
  const next = answersShownLater(props.rows, props.cwd);
  // The same set while nothing moved, so a streamed update does not redraw every card.
  const same = next.size === shownLater.size && [...next].every((key) => shownLater.has(key));
  if (!same) setShownLater(next);
  return <ShownLaterContext value={same ? shownLater : next}>{props.children}</ShownLaterContext>;
}

export function JocaAnswerFiles(props: {
  readonly rowId: string;
  readonly text: string;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef | null;
  readonly agentDirectories?: (() => ReadonlyArray<AgentDirectoryGroup>) | undefined;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const shownLater = use(ShownLaterContext);
  const canRead = useCanReadPreviews(props.threadRef);
  const files = props.threadRef === null ? [] : filesInAnswer(props.text, props.cwd);
  if (props.threadRef === null || !canRead || files.length === 0) return null;
  const { threadRef } = props;
  const shown = expanded ? files : files.slice(0, JOCA_FILES_SHOWN_AT_FIRST);
  const hidden = files.length - JOCA_FILES_SHOWN_AT_FIRST;
  return (
    <div className="mt-2 flex flex-col items-start gap-2">
      {shown.map((file) => (
        <AnswerFileCard
          key={file.path}
          file={file}
          threadRef={threadRef}
          cwd={props.cwd}
          agentDirectories={props.agentDirectories}
          replaced={shownLater.has(shownLaterKey(props.rowId, file.path))}
        />
      ))}
      {hidden > 0 ? (
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          data-scroll-anchor-ignore
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? gt`Show less` : gt`Show ${{ count: hidden }} more`}
        </Button>
      ) : null}
    </div>
  );
}

function AnswerFileCard({
  file,
  threadRef,
  cwd,
  agentDirectories,
  replaced,
}: {
  readonly file: AnswerFile;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  readonly agentDirectories: (() => ReadonlyArray<AgentDirectoryGroup>) | undefined;
  /** A later answer shows this file, so here only its name stays. */
  readonly replaced: boolean;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const canOpen = useCanOpenInJocaBrowser(threadRef);
  const findFile = useWorkspaceFileMatch({
    environmentId: threadRef.environmentId,
    threadRef,
    cwd,
    agentDirectories,
  });
  const workspaceRevision = use(WorkspaceMutationIdContext);
  // Where the file was found when it was not where the answer says.
  const [found, setFound] = useState<FoundElsewhere | null>(null);
  const match = foundUnder(found, workspaceRevision);
  const searches = useRef(0);
  const writtenKey = JSON.stringify([threadRef.environmentId, threadRef.threadId, file.path]);
  const resourceRef = match ? refForMatch(match) : file.resourceRef;
  const lookElsewhere = async () => {
    const search = ++searches.current;
    const other = wasShownAsWritten(writtenKey)
      ? null
      : await findFile(file.link).catch(() => null);
    // The written file can turn up while another is being looked for.
    const path = wasShownAsWritten(writtenKey) ? null : other;
    if (search === searches.current) setFound({ revision: workspaceRevision, path });
    return path;
  };
  const [opening, setOpening] = useState(false);
  const isPage = file.kind === "html";
  const openFile = async () => {
    const options = { quiet: true, ...(isPage ? { fullPage: true } : {}) };
    let path = match ?? null;
    let failed: string | undefined;
    if (canOpen) {
      let opened = await openInJocaBrowser(threadRef, resourceRef, options);
      if (opened.error === undefined) {
        if (!match) rememberShownAsWritten(writtenKey);
        return;
      }
      // Only a file that is not there is looked for; a failing browser or connection is not that.
      if (match === undefined && opened.refusal === "not-found") {
        path = await lookElsewhere();
        if (path !== null) {
          opened = await openInJocaBrowser(threadRef, refForMatch(path), options);
          if (opened.error === undefined) return;
        }
      }
      failed = opened.error;
    }
    useRightPanelStore
      .getState()
      .openFile(threadRef, resolvePanelFilePath(threadRef, path ?? file.path, cwd));
    if (failed !== undefined) await reportOpenFailure(failed);
  };
  const open = () => {
    if (opening) return;
    setOpening(true);
    void openFile().finally(() => setOpening(false));
  };
  const folder = elsewhereFolder(match, file.path, cwd);
  return (
    <div className="w-full max-w-[36rem] overflow-hidden rounded-xl border border-border">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <PierreEntryIcon pathValue={file.name} kind="file" theme={resolvedTheme} />
        {isPage ? (
          <span className="min-w-0 flex-1 truncate text-sm" dir={textDirection(file.name)}>
            {file.name}
          </span>
        ) : (
          <button
            type="button"
            aria-label={gt`Open ${{ name: file.name }}`}
            dir={textDirection(file.name)}
            className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-start text-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={open}
          >
            {file.name}
          </button>
        )}
        {isPage ? (
          <SharedTooltipTrigger
            render={
              <Button type="button" size="xs" variant="outline" disabled={opening} onClick={open} />
            }
            label={gt`This page can run code and use the internet.`}
          >
            <T>Open the page</T>
          </SharedTooltipTrigger>
        ) : (
          <JocaBrowserButton threadRef={threadRef} target={resourceRef} />
        )}
      </div>
      {folder === null ? null : (
        <div className="flex px-3 pb-1.5 text-xs text-muted-foreground">
          <MiddleTruncate value={gt`Found in ${{ folder }}`} />
        </div>
      )}
      {replaced ? null : (
        <div className="border-t border-border">
          <JocaPreviewBody
            threadRef={threadRef}
            resourceRef={resourceRef}
            name={file.name}
            kind={file.kind}
            onOpen={open}
            onMissing={match === undefined ? () => void lookElsewhere() : undefined}
            onShown={match ? undefined : () => rememberShownAsWritten(writtenKey)}
          />
        </div>
      )}
    </div>
  );
}
