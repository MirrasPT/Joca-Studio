import {
  AuthFilesystemReadScope,
  type EnvironmentId,
  type JocaPreviewKind,
  type JocaPreviewResourceRef,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { jocaBrowserPreviewUrl } from "@t3tools/shared/jocaConteudo";
import { msg, useMessages } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useOpenLocalPreview } from "../../features/browser/useOpenLocalPreview";
import { useEnvironmentScopeDenied, usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useServesPreviews } from "./capacidade";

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
  | { readonly _tag: "page"; readonly currentUrl: () => Promise<string | null> };

export function useCanReadPreviews(environmentId: EnvironmentId): boolean {
  const served = useServesPreviews(environmentId);
  // Only a refusal counts: the grant is unknown while a dropped connection comes back, and hiding
  // a card then would lose what the person wrote in its page.
  const denied = useEnvironmentScopeDenied(environmentId, AuthFilesystemReadScope);
  return served && !denied;
}

/** Android's web view cannot draw a PDF, so there the system viewer is the only way to open one. */
export function browserShows(kind: JocaPreviewKind): boolean {
  return Platform.OS !== "android" || kind !== "pdf";
}

/** Opens in the app's browser, or says why it could not. */
export function useOpenInJocaBrowser(environmentId: EnvironmentId, threadId: ThreadId) {
  const m = useMessages();
  const openPage = useOpenLocalPreview();
  const connection = usePreparedConnection(environmentId);
  const resolve = useAtomCommand(resolveCommand, { reportFailure: false });
  return async (
    target: JocaBrowserTarget,
    options: {
      /** Only from a tap on a project page: it then has the network and its folder's files. */
      readonly fullPage?: boolean;
    } = {},
  ) => {
    const fail = (detail: string) => Dialog.alert(m(msg("Could not open in Joca Browser")), detail);
    if (connection._tag === "None") {
      return fail(m(msg("Reconnect to this environment and try again.")));
    }
    let url: string | null;
    if (target._tag === "url") {
      url = target.url;
    } else if (target._tag === "page") {
      url = await target.currentUrl();
      if (!url) return fail(m(msg("Reconnect to this environment and try again.")));
    } else {
      const resolved = await resolve({
        environmentId,
        input: {
          resourceRef: target,
          threadId,
          ...(options.fullPage ? { fullPage: true } : {}),
        },
      });
      if (resolved._tag === "Failure") {
        const error = squashAtomCommandFailure(resolved);
        return fail(errorDisplayMessage(error, m) ?? m(msg("Please try again.")));
      }
      const { relativeUrl, kind, fileName, mimeType } = resolved.value;
      const assetUrl = resolveAssetUrl(connection.value.httpBaseUrl, relativeUrl);
      url = assetUrl && jocaBrowserPreviewUrl({ assetUrl, kind, name: fileName, mimeType });
    }
    if (!url) return fail(m(msg("The file could not be opened.")));
    openPage({ environmentId, threadId, streamed: false }, url);
  };
}
