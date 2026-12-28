import type { JocaPreviewKind, JocaPreviewResourceRef, ScopedThreadRef } from "@t3tools/contracts";
import { officePreviewKind } from "@t3tools/shared/filePreview";
import {
  keepShownPreview,
  previewRefusal,
  type ShownPreview,
} from "@t3tools/client-runtime/state/joca-conteudo";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { JOCA_ISOLATED_HTML_SANDBOX, readIsolatedPageLink } from "@t3tools/shared/jocaHtmlIsolado";
import { T, useGT } from "gt-react";
import { type MouseEvent, use, useEffect, useEffectEvent, useRef, useState } from "react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { useOpenLink } from "~/browser/useOpenLink";
import { WorkspaceMutationIdContext } from "~/components/chat/ChatMarkdownMedia";
import { BinaryFilePreview } from "~/components/files/BinaryFilePreview";
import { BrowserDocumentFrame } from "~/components/files/BrowserDocumentFrame";
import { FileSurfaceFailure, FileSurfaceLoading } from "~/components/files/fileSurfaceChrome";
import { OfficeFilePreview } from "~/components/files/OfficeFilePreview";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { observeIntersection } from "~/lib/observeIntersection";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useEnvironmentQuery } from "~/state/query";
import { usePreparedConnection } from "~/state/session";

import {
  openInJocaBrowser,
  previewResolveQuery,
  useCanOpenInJocaBrowser,
  useCanReadPreviews,
} from "./abrir";

const CONTROL_SELECTOR =
  "button, a, input, select, textarea, summary, [role=tab], [role=treeitem], [role=button]";

/**
 * The content of a document, archive or page inside the conversation. It loads only near the
 * screen, at a fixed height, so a long conversation neither slows down nor jumps.
 */
export function JocaPreviewBody(props: {
  readonly threadRef: ScopedThreadRef;
  readonly resourceRef: JocaPreviewResourceRef;
  readonly name: string;
  readonly mimeType?: string;
  readonly kind: JocaPreviewKind;
  /** One click on a file opens it. A page keeps its clicks. */
  readonly onOpen?: (() => void) | undefined;
  /** Looks for a file that is not where its link says. Unset once there is nowhere left to look. */
  readonly onMissing?: (() => void) | undefined;
  /** The file came and is on screen. */
  readonly onShown?: (() => void) | undefined;
}) {
  const { threadRef, resourceRef, kind, name } = props;
  const [near, setNear] = useState(false);
  const canRead = useCanReadPreviews(threadRef);
  if (!canRead) return null;
  const openOnClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    if (event.target.closest(CONTROL_SELECTOR)) return;
    if (event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false) return;
    props.onOpen?.();
  };
  return (
    <div
      ref={(element) => {
        if (element === null || near) return;
        return observeIntersection(element, (entry) => entry.isIntersecting && setNear(true), {
          rootMargin: "300px",
        });
      }}
      data-thread-find-ignore
      data-joca-preview
      className="flex h-80 min-h-0 w-full flex-col overflow-hidden bg-background text-foreground"
      onClick={kind === "html" || !props.onOpen ? undefined : openOnClick}
    >
      {near ? (
        <PreviewContent
          threadRef={threadRef}
          resourceRef={resourceRef}
          kind={kind}
          name={name}
          mimeType={props.mimeType ?? ""}
          onMissing={props.onMissing}
          onShown={props.onShown}
        />
      ) : null}
    </div>
  );
}

function PreviewContent(props: {
  readonly threadRef: ScopedThreadRef;
  readonly resourceRef: JocaPreviewResourceRef;
  readonly name: string;
  readonly mimeType: string;
  readonly kind: JocaPreviewKind;
  readonly onMissing: (() => void) | undefined;
  readonly onShown: (() => void) | undefined;
}) {
  const gt = useGT();
  const { threadRef, resourceRef, name, kind } = props;
  const connection = usePreparedConnection(threadRef.environmentId);
  const workspaceMutationId = use(WorkspaceMutationIdContext);
  const file = useEnvironmentQuery(
    revisionedQuery(
      previewResolveQuery({
        environmentId: threadRef.environmentId,
        input: { resourceRef, threadId: threadRef.threadId },
      }),
      resourceRef._tag === "attachment" ? undefined : workspaceMutationId,
    ),
  );
  const refusal = previewRefusal(file.failure);
  const key = JSON.stringify([threadRef, resourceRef]);
  const url =
    file.data !== null && connection._tag === "Some"
      ? resolveAssetUrl(connection.value.httpBaseUrl, file.data.relativeUrl)
      : null;
  const [kept, setKept] = useState<ShownPreview | null>(null);
  const [refusedUrl, setRefusedUrl] = useState<string | null>(null);
  const shown =
    refusal !== null
      ? null
      : keepShownPreview(
          kept,
          key,
          file.data !== null && url !== null ? { file: file.data, url } : null,
          refusedUrl,
        );
  if (shown !== kept) setKept(shown);
  const { onMissing } = props;
  const lookElsewhere = useEffectEvent(() => onMissing?.());
  const searching = refusal === "not-found" && onMissing !== undefined;
  const missing = searching && !file.isPending ? file.failure : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a file search on the environment once the server says the file is not there
  useEffect(() => {
    if (missing === null) return;
    // A tick later: a cached answer is asked again as soon as it is read, and only the new one counts.
    const search = setTimeout(lookElsewhere, 0);
    return () => clearTimeout(search);
  }, [missing]);
  const noteShown = useEffectEvent(() => props.onShown?.());
  const onScreen = shown === null ? null : shown.key;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records that the file the answer wrote exists on the environment
  useEffect(() => {
    if (onScreen !== null) noteShown();
  }, [onScreen]);

  if (shown === null) {
    return file.error !== null && !searching ? (
      <FileSurfaceFailure message={file.error} onRetry={file.refresh} />
    ) : file.data !== null && connection._tag === "Some" ? (
      <FileSurfaceFailure message={gt`The file could not be opened.`} onRetry={file.refresh} />
    ) : (
      <FileSurfaceLoading />
    );
  }
  const { url: src } = shown;
  const { sizeBytes, revision = "" } = shown.file;
  const officeKind = officePreviewKind({ name, mimeType: props.mimeType });
  if (kind === "office" && officeKind !== null) {
    return <OfficeFilePreview src={src} name={name} kind={officeKind} sizeBytes={sizeBytes} />;
  }
  if (kind === "archive") {
    return (
      <BinaryFilePreview
        src={src}
        name={name}
        kind="archive"
        onRetry={() => {
          setRefusedUrl(src);
          file.refresh();
        }}
      />
    );
  }
  if (kind === "pdf") {
    return (
      <BrowserDocumentFrame
        src={src}
        title={name}
        pdf
        threadRef={threadRef}
        documentId={key}
        documentKey={JSON.stringify([key, revision, src])}
      />
    );
  }
  if (kind === "html") {
    return shown.file.needsFullPage ? (
      <p className="flex flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground">
        <T>
          This page needs its folder's files or the internet to look right. Open the page to see it.
        </T>
      </p>
    ) : (
      <>
        <IsolatedPage
          key={src}
          src={src}
          title={name}
          // An attached page came from anywhere, so its links stay closed.
          threadRef={resourceRef._tag === "attachment" ? null : threadRef}
        />
        {shown.file.missingParts ? (
          <p className="shrink-0 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
            <T>
              Something is missing from this page: a file it uses was not found or cannot be shown
              here.
            </T>
          </p>
        ) : null}
      </>
    );
  }
  return <FileSurfaceFailure message={gt`This type of file has no preview.`} />;
}

/** One click keeps the window activated for up to this long. */
const CLICK_LIFE_MS = 5_000;

function IsolatedPage(props: {
  readonly src: string;
  readonly title: string;
  /** Where the page's links open; null keeps them closed. */
  readonly threadRef: ScopedThreadRef | null;
}) {
  const { threadRef } = props;
  const view = useOwnerWindow();
  const frame = useRef<HTMLIFrameElement>(null);
  /** The link the page asked for, which only the person opens. */
  const [question, setQuestion] = useState<{ url: string; open: boolean } | null>(null);
  const asking = useRef(false);
  const quietUntil = useRef(Number.NEGATIVE_INFINITY);
  const canOpenInBrowser = useCanOpenInJocaBrowser(threadRef);
  const openLink = useOpenLink(threadRef);
  const onMessage = useEffectEvent((event: MessageEvent) => {
    const page = frame.current;
    if (threadRef === null || page === null || page.contentWindow === null) return;
    // The page runs one frame below the one the server wraps it in.
    if (event.source === null || !("parent" in event.source)) return;
    if (event.source.parent !== page.contentWindow) return;
    const url = readIsolatedPageLink(event.data);
    // The page can send this by itself, but not click itself.
    const clicked = view.navigator.userActivation.isActive && view.document.activeElement === page;
    if (url === null || !clicked || asking.current || event.timeStamp < quietUntil.current) return;
    asking.current = true;
    setQuestion({ url, open: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the links clicked inside the page
  useEffect(() => {
    const listen = (event: MessageEvent) => onMessage(event);
    view.addEventListener("message", listen);
    return () => view.removeEventListener("message", listen);
  }, [view]);
  const close = (at: number) => {
    asking.current = false;
    // The answer was a click too, which the page must not ride on to ask again.
    quietUntil.current = at + CLICK_LIFE_MS;
    setQuestion((current) => current && { ...current, open: false });
  };
  const openAsked = () => {
    if (threadRef === null || question === null) return;
    const { url } = question;
    if (canOpenInBrowser) void openInJocaBrowser(threadRef, { _tag: "url", url });
    else void openLink(url).catch((cause: unknown) => console.error(cause));
  };
  return (
    <>
      <iframe
        data-joca-sem-traducao="atributos"
        ref={frame}
        src={props.src}
        title={props.title}
        sandbox={JOCA_ISOLATED_HTML_SANDBOX}
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 border-0 bg-white scheme-light"
      />
      <AlertDialog
        open={question?.open === true}
        onOpenChange={(open, details) => {
          if (!open) close(details.event.timeStamp);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Open this link?</T>
            </AlertDialogTitle>
            <AlertDialogDescription className="break-all">
              <span data-joca-sem-traducao>{question?.url}</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              onClick={(event) => {
                close(event.timeStamp);
                openAsked();
              }}
            >
              <T>Open</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
