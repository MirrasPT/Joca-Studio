import type { AssetResource, EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  JOCA_ISOLATED_HTML_MAX_BYTES,
  isolatedHtmlPage,
  readIsolatedPageLink,
} from "@t3tools/shared/jocaHtmlIsolado";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { File } from "expo-file-system";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import { WebView, type WebViewProps } from "react-native-webview";

import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewLoading, FilePreviewNotice } from "../../features/files/FilePreviewFeedback";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { useAssetUrlState } from "../../state/assets";

const withoutFragment = (url: string) => url.split("#", 1)[0];

/**
 * Shows a file in a web view that stays on its own page. `untrusted` is a page someone attached:
 * it gets no message channel to the app and no way to open another page.
 */
export function JocaFilePage(props: {
  readonly source: { readonly uri: string } | { readonly html: string };
  readonly name: string;
  readonly untrusted?: boolean;
  /** Where the links tapped in an isolated page open. Without it they stay closed. */
  readonly onOpenLink?: ((url: string) => void) | undefined;
}) {
  const gt = useGT();
  // Where a finger came down; null once it moved, which scrolls the conversation.
  const finger = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const lastTapAt = useRef(Number.NEGATIVE_INFINITY);
  const { onOpenLink } = props;
  const [failed, setFailed] = useState(false);
  const { source } = props;
  const page = "uri" in source ? withoutFragment(source.uri) : null;
  if (failed) {
    return (
      <FilePreviewNotice title={gt`No preview for this file`}>
        {gt`The file could not be rendered.`}
      </FilePreviewNotice>
    );
  }
  const linkProps: WebViewProps = props.untrusted
    ? { onOpenWindow: () => undefined }
    : {
        onOpenWindow: (event) => {
          void tryOpenWebLink(event.nativeEvent.targetUrl, "file-preview");
        },
      };
  const messageProps: WebViewProps = onOpenLink
    ? {
        injectedJavaScript: FORWARD_LINKS_SCRIPT,
        onMessage: (event) => {
          const url = readIsolatedPageLink(parseMessage(event.nativeEvent.data));
          // The page can send this by itself, but not tap itself. One tap asks one question.
          if (url === null || asking || Date.now() - lastTapAt.current > TAP_LIFE_MS) return;
          lastTapAt.current = Number.NEGATIVE_INFINITY;
          asking = true;
          void Dialog.confirm({
            title: gt`Open this link?`,
            message: url,
            confirmText: gt`Open`,
            onConfirm: () => {
              asking = false;
              onOpenLink(url);
            },
            onCancel: () => {
              asking = false;
            },
          });
        },
      }
    : {};
  const view = (
    <WebView
      source={source}
      originWhitelist={["*"]}
      accessibilityLabel={props.name}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction
      allowFileAccess={false}
      mixedContentMode="never"
      nestedScrollEnabled
      textZoom={100}
      onShouldStartLoadWithRequest={(request) =>
        request.url === "about:srcdoc" ||
        request.url === "about:blank" ||
        (page !== null && withoutFragment(request.url) === page) ||
        (!props.untrusted && request.isTopFrame === false)
      }
      {...linkProps}
      {...messageProps}
      onError={() => setFailed(true)}
      onHttpError={(event) => {
        if (withoutFragment(event.nativeEvent.url) === page) setFailed(true);
      }}
      onContentProcessDidTerminate={() => setFailed(true)}
      onRenderProcessGone={() => setFailed(true)}
      startInLoadingState
      renderLoading={() => (
        <View className="absolute inset-0">
          <FilePreviewLoading message={gt`Loading file...`} />
        </View>
      )}
      style={{ flex: 1, backgroundColor: "transparent" }}
    />
  );
  return onOpenLink ? (
    <View
      className="flex-1"
      onTouchStart={({ nativeEvent }) => {
        finger.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
      }}
      onTouchMove={({ nativeEvent }) => {
        const down = finger.current;
        if (down && Math.hypot(nativeEvent.pageX - down.x, nativeEvent.pageY - down.y) > TAP_SLOP) {
          finger.current = null;
        }
      }}
      onTouchEnd={() => {
        if (finger.current) lastTapAt.current = Date.now();
        finger.current = null;
      }}
      // The conversation took the finger to scroll.
      onTouchCancel={() => {
        finger.current = null;
      }}
    >
      {view}
    </View>
  ) : (
    view
  );
}

const TAP_LIFE_MS = 2_000;
/** How far a finger may drift and still count as a tap. */
const TAP_SLOP = 10;
/** One question at a time: what pages ask for while it is open is dropped. */
let asking = false;

/** The page runs in a frame of the one the web view loads, which hands its links to the app. */
const FORWARD_LINKS_SCRIPT = `addEventListener("message",(event)=>{if(event.source===frames[0])window.ReactNativeWebView.postMessage(JSON.stringify(event.data))});true;`;

function parseMessage(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

const localPageAtom = Atom.family((uri: string) =>
  Atom.make(
    Effect.tryPromise({
      try: async () => {
        const file = new File(uri);
        return (file.size ?? 0) > JOCA_ISOLATED_HTML_MAX_BYTES
          ? null
          : isolatedHtmlPage(await file.text());
      },
      catch: (cause) => ({ _tag: "LocalPageUnreadable" as const, cause }),
    }),
  ).pipe(Atom.withLabel("joca:local-html-page")),
);

/** An HTML file still in the draft, isolated on the phone because no server has it yet. */
export function JocaLocalHtml(props: { readonly uri: string; readonly name: string }) {
  const gt = useGT();
  const page = useAtomValue(localPageAtom(props.uri));
  if (AsyncResult.isFailure(page)) {
    return <FilePreviewNotice>{gt`Could not read this file.`}</FilePreviewNotice>;
  }
  if (!AsyncResult.isSuccess(page)) return <FilePreviewLoading message={gt`Loading file...`} />;
  if (page.value === null) {
    return (
      <FilePreviewNotice>
        {gt`This page is too large to preview. Download it instead.`}
      </FilePreviewNotice>
    );
  }
  return <JocaFilePage untrusted source={{ html: page.value }} name={props.name} />;
}

/** A sent HTML file, which the server wraps so that it reaches neither the app nor the network. */
export function JocaAttachmentHtml(props: {
  readonly environmentId: EnvironmentId;
  readonly resource: Extract<AssetResource, { readonly _tag: "attachment" }>;
  readonly name: string;
}) {
  const gt = useGT();
  const asset = useAssetUrlState(props.environmentId, {
    ...props.resource,
    renderIntent: "isolated",
  });
  if (asset._tag === "Failure") {
    return <FilePreviewNotice>{gt`The attachment is unavailable.`}</FilePreviewNotice>;
  }
  if (asset._tag !== "Success") return <FilePreviewLoading message={gt`Loading file...`} />;
  return <JocaFilePage key={asset.url} untrusted source={{ uri: asset.url }} name={props.name} />;
}
