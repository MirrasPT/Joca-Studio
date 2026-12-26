import {
  type AssetResource,
  AuthFilesystemReadScope,
  AuthPreviewOperateScope,
  type EnvironmentId,
  JOCA_PREVIEW_OPEN_EVENT,
  JocaPreviewOpenEvent,
  type JocaPreviewOpenResult,
  type JocaPreviewResourceRef,
  type ScopedThreadRef,
  type ServerConfig,
  WS_METHODS,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { previewRefusal } from "@t3tools/client-runtime/state/joca-conteudo";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { jocaBrowserPreviewUrl } from "@t3tools/shared/jocaConteudo";
import * as Schema from "effect/Schema";
import { getMessages, msg } from "gt-react";

import { resolveAssetUrl } from "~/assets/assetUrls";
import { type OpenPreviewMutation, openUrlInPreview } from "~/browser/openFileInPreview";
import { isPreviewAvailableFor, usePreviewAvailable } from "~/browser/previewRuntime";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { serverEnvironment } from "~/state/server";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "~/state/session";

import { fileTabKey, openOnce, openPreviewInFileTab } from "./separadores";
import { textoDoEcra } from "~/joca/i18n/texto";

/** The signed address and the size of a file shown in a conversation. */
export const previewResolveQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:joca:preview-resolve",
  tag: WS_METHODS.jocaPreviewResolve,
});

const resolveCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:preview-resolve-now",
  tag: WS_METHODS.jocaPreviewResolve,
});

export type JocaBrowserTarget =
  | JocaPreviewResourceRef
  | { readonly _tag: "url"; readonly url: string }
  /** A page the app already shows. Its signed address may be too old to open again. */
  | {
      readonly _tag: "page";
      readonly id: string;
      readonly currentUrl: () => Promise<string | null>;
    };

export interface OpenOptions {
  readonly atMs?: number | undefined;
  /** Only from a click on a project page: it then has the network and the files of its folder. */
  readonly fullPage?: boolean;
}

/** What a tab opens for a file the chat shows; null for files that belong to no conversation. */
export function browserTargetFor(resource: AssetResource | undefined): JocaBrowserTarget | null {
  switch (resource?._tag) {
    case "attachment":
      return {
        _tag: "attachment",
        attachmentId: resource.attachmentId,
        ...(resource.fileName ? { fileName: resource.fileName } : {}),
        ...(resource.mimeType ? { mimeType: resource.mimeType } : {}),
      };
    case "workspace-file":
    case "media-file":
      return { _tag: resource._tag, path: resource.path };
    default:
      return null;
  }
}

/** Opens in a new tab of the app's browser. Rejects with a message made for the user. */
async function openTab(
  threadRef: ScopedThreadRef,
  target: JocaBrowserTarget,
  key: string | null,
  { atMs, fullPage }: OpenOptions,
): Promise<string | undefined> {
  const m = await getMessages();
  const { environmentId, threadId } = threadRef;
  const connection = readPreparedConnection(environmentId);
  if (!connection) throw new Error(m(msg("Reconnect to this environment and try again.")));
  if (
    !isPreviewAvailableFor(environmentId) ||
    !readEnvironmentScope(environmentId, AuthPreviewOperateScope)
  ) {
    throw new Error(m(msg("Joca Browser is not available on this device.")));
  }
  let url: string | null;
  let revision: string | undefined;
  if (target._tag === "url") {
    url = target.url;
  } else if (target._tag === "page") {
    url = await target.currentUrl();
    if (!url) throw new Error(m(msg("Reconnect to this environment and try again.")));
    // What the assistant drew never changes.
    revision = target.id;
  } else {
    const resolved = await runAtomCommand(
      appAtomRegistry,
      resolveCommand,
      {
        environmentId,
        input: { resourceRef: target, threadId, ...(fullPage ? { fullPage } : {}) },
      },
      { reportFailure: false },
    );
    if (resolved._tag === "Failure") throw squashAtomCommandFailure(resolved);
    const { relativeUrl, kind, fileName, mimeType } = resolved.value;
    const assetUrl = resolveAssetUrl(connection.httpBaseUrl, relativeUrl);
    url = assetUrl && jocaBrowserPreviewUrl({ assetUrl, kind, name: fileName, mimeType, atMs });
    // A moment of a video opens there, not where its tab was left.
    if (atMs === undefined) revision = resolved.value.revision;
  }
  if (!url) throw new Error(m(msg("The file could not be opened.")));

  let tabId: string | undefined;
  const openPreview: OpenPreviewMutation = (input) =>
    runAtomCommand(appAtomRegistry, previewEnvironment.open, input, { reportFailure: false });
  const openInTab =
    key === null
      ? openPreview
      : openPreviewInFileTab({
          key,
          threadRef,
          revision: () => revision,
          openPreview,
          closePreview: (input) =>
            runAtomCommand(appAtomRegistry, previewEnvironment.close, input, {
              reportFailure: false,
            }),
        });
  const opened = await openUrlInPreview({
    threadRef,
    url,
    openPreview: async (input) => {
      const result = await openInTab(input);
      if (result._tag === "Success") tabId = result.value.tabId;
      return result;
    },
  });
  if (opened._tag === "Failure") throw squashAtomCommandFailure(opened);
  return tabId;
}

const tabFileId = (target: JocaBrowserTarget): string | null => {
  switch (target._tag) {
    case "url":
      return null;
    case "page":
      return target.id;
    case "attachment":
      return target.attachmentId;
    default:
      return target.path;
  }
};

/** Says why Joca Browser did not open a file. */
export async function reportOpenFailure(error: string): Promise<void> {
  const m = await getMessages();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Could not open in Joca Browser")),
      description: textoDoEcra(error),
    }),
  );
}

/**
 * Says why in a toast when it fails, unless `quiet`. Gives the reason back, with the server's
 * refusal when the file is what it would not open.
 */
export async function openInJocaBrowser(
  threadRef: ScopedThreadRef,
  target: JocaBrowserTarget,
  options: OpenOptions & { readonly quiet?: boolean } = {},
): Promise<{
  readonly tabId?: string;
  readonly error?: string;
  readonly refusal?: ReturnType<typeof previewRefusal>;
}> {
  const id = tabFileId(target);
  const key =
    id === null
      ? null
      : fileTabKey(threadRef, { id, ...(options.fullPage ? { fullPage: true } : {}) });
  try {
    const open = () => openTab(threadRef, target, key, options);
    const tabId = await (key === null ? open() : openOnce(key, open));
    return tabId === undefined ? {} : { tabId };
  } catch (cause) {
    const m = await getMessages();
    const error = thrownErrorMessage(cause, m) ?? m(msg("Please try again."));
    if (!options.quiet) await reportOpenFailure(error);
    return { error, refusal: previewRefusal(cause) };
  }
}

/** Answers `joca.preview.open`, for areas that ask for a file to be shown. */
async function openJocaPreview(event: JocaPreviewOpenEvent): Promise<JocaPreviewOpenResult> {
  const { requestId, environmentId, threadId, resourceRef, atMs } = event;
  const { refusal: _refusal, ...result } = await openInJocaBrowser(
    { environmentId, threadId },
    resourceRef,
    { atMs },
  );
  return { requestId, ...result } as JocaPreviewOpenResult;
}

export function useCanOpenInJocaBrowser(threadRef: ScopedThreadRef | null): boolean {
  const environmentId = threadRef?.environmentId ?? null;
  const available = usePreviewAvailable(environmentId);
  return useEnvironmentScope(environmentId, AuthPreviewOperateScope) && available;
}

const servesPreviews = (config: ServerConfig | null): boolean =>
  config?.environment.capabilities.jocaPreview === true;

/** False for a machine from before previews: it neither resolves files nor isolates pages. */
export function useServesPreviews(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(serverEnvironment.configValueAtom(environmentId), servesPreviews);
}

export function useCanReadPreviews(threadRef: ScopedThreadRef | null): boolean {
  const environmentId = threadRef?.environmentId ?? null;
  const served = useServesPreviews(environmentId);
  // Only a refusal counts: the grant is unknown while a dropped connection comes back, and hiding
  // a card then would lose what the person wrote in its page.
  const denied = useEnvironmentScopeDenied(environmentId, AuthFilesystemReadScope);
  return served && !denied;
}

const isOpenEvent = Schema.is(JocaPreviewOpenEvent);

export function listenForPreviewOpen(): () => void {
  const listen = (event: Event) => {
    if (event instanceof CustomEvent && isOpenEvent(event.detail)) {
      void openJocaPreview(event.detail);
    }
  };
  window.addEventListener(JOCA_PREVIEW_OPEN_EVENT, listen);
  return () => window.removeEventListener(JOCA_PREVIEW_OPEN_EVENT, listen);
}
