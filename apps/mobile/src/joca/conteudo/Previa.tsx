import type {
  EnvironmentId,
  JocaPreviewKind,
  JocaPreviewResourceRef,
  ThreadId,
} from "@t3tools/contracts";
import {
  keepShownPreview,
  previewRefusal,
  type ShownPreview,
} from "@t3tools/client-runtime/state/joca-conteudo";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { useIsFocused } from "@react-navigation/native";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { jocaBrowserPreviewUrl } from "@t3tools/shared/jocaConteudo";
import { T, useGT, useMessages } from "gt-react-native";
import { useContext, useEffect, useEffectEvent, useState } from "react";
import { Pressable, View } from "react-native";

import { PdfPreview } from "../../components/PdfPreview";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { FilePreviewLoading } from "../../features/files/FilePreviewFeedback";
import { ThreadMediaVisibleContext } from "../../features/threads/ThreadMarkdownVideo";
import { WorkspaceMutationIdContext } from "../../features/threads/workspaceMutationIdContext";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
import { browserShows, previewResolveQuery, useOpenInJocaBrowser } from "./abrir";
import { JocaBrowserButton } from "./BotaoBrowser";
import { JocaFilePage } from "./PaginaDeFicheiro";

const PREVIEW_HEIGHT = 240;
/** Past this a phone would download too much without being asked; the file still opens on a tap. */
const INLINE_MAX_BYTES = 25 * 1024 * 1024;

interface PreviewProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly resourceRef: JocaPreviewResourceRef;
  readonly name: string;
  readonly kind: JocaPreviewKind;
  /** Looks for a file that is not where its link says. Unset once there is nowhere left to look. */
  readonly onMissing?: (() => void) | undefined;
  /** The file came and is on screen. */
  readonly onShown?: (() => void) | undefined;
}

/**
 * A document, archive or page under its name. A tap opens it, except on a page, where touches
 * belong to the page and only the name and the button open it.
 */
export function JocaPreviewCard(
  props: PreviewProps & {
    readonly detail?: string;
    readonly onOpen: () => void;
    readonly onLongPress?: () => void;
    /** A later answer shows this file, so here only its name stays. */
    readonly replaced?: boolean;
  },
) {
  const gt = useGT();
  const visible = useContext(ThreadMediaVisibleContext);
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  const focused = useIsFocused();
  const isPage = props.kind === "html";
  const isProjectPage = isPage && props.resourceRef._tag !== "attachment";
  // A page runs code, so it stops once it is off the screen or under another one.
  const loaded = isPage ? visible && focused : seen;
  const content = (
    <View
      style={{ height: PREVIEW_HEIGHT }}
      className="border-t border-border bg-sheet"
      pointerEvents={isPage ? "auto" : "none"}
    >
      {loaded ? <PreviewContent {...props} /> : null}
    </View>
  );
  return (
    <View
      className="my-1 overflow-hidden rounded-xl border border-border bg-card"
      style={{ width: 320, maxWidth: "100%" }}
    >
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ name: props.name }}`}
          accessibilityValue={props.detail ? { text: props.detail } : undefined}
          onPress={props.onOpen}
          onLongPress={props.onLongPress}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 py-2 pl-3 active:bg-subtle"
        >
          <PierreEntryIcon path={props.name} kind="file" size={20} />
          <View className="min-w-0 flex-1">
            <Text className="font-t3-medium text-sm text-foreground" numberOfLines={1}>
              {props.name}
            </Text>
            {props.detail ? (
              <Text
                className="text-xs text-foreground-muted"
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {props.detail}
              </Text>
            ) : null}
          </View>
        </Pressable>
        {isProjectPage ? (
          <OpenPageButton {...props} />
        ) : browserShows(props.kind) ? (
          <JocaBrowserButton
            environmentId={props.environmentId}
            threadId={props.threadId}
            target={props.resourceRef}
          />
        ) : null}
      </View>
      {isProjectPage ? (
        <Text className="px-3 pb-2 text-xs text-foreground-muted">
          <T>This page can run code and use the internet.</T>
        </Text>
      ) : null}
      {props.replaced ? null : isPage ? (
        content
      ) : (
        <Pressable
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          onPress={props.onOpen}
          onLongPress={props.onLongPress}
        >
          {content}
        </Pressable>
      )}
    </View>
  );
}

function OpenPageButton(props: PreviewProps) {
  const open = useOpenInJocaBrowser(props.environmentId, props.threadId);
  const [opening, setOpening] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: opening, busy: opening }}
      disabled={opening}
      className="min-h-11 justify-center px-3 active:opacity-70"
      onPress={() => {
        setOpening(true);
        void open(props.resourceRef, { fullPage: true }).finally(() => setOpening(false));
      }}
    >
      <Text className="font-t3-medium text-sm text-foreground">
        <T>Open the page</T>
      </Text>
    </Pressable>
  );
}

function PreviewContent(props: PreviewProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const connection = usePreparedConnection(props.environmentId);
  const { environmentId, threadId, resourceRef, name } = props;
  const openInBrowser = useOpenInJocaBrowser(environmentId, threadId);
  const workspaceMutationId = useContext(WorkspaceMutationIdContext);
  const resolved = useEnvironmentQuery(
    revisionedQuery(
      previewResolveQuery({ environmentId, input: { resourceRef, threadId } }),
      resourceRef._tag === "attachment" ? undefined : workspaceMutationId,
    ),
  );
  const refusal = previewRefusal(resolved.failure);
  const answer = resolved.data;
  const answerAsset =
    answer !== null && connection._tag === "Some"
      ? resolveAssetUrl(connection.value.httpBaseUrl, answer.relativeUrl)
      : null;
  const answerUrl =
    answer !== null && answerAsset !== null
      ? jocaBrowserPreviewUrl({
          assetUrl: answerAsset,
          kind: answer.kind,
          name,
          mimeType: answer.mimeType,
        })
      : null;
  const [kept, setKept] = useState<ShownPreview | null>(null);
  const [refusedUrl, setRefusedUrl] = useState<string | null>(null);
  const shown =
    refusal !== null
      ? null
      : keepShownPreview(
          kept,
          JSON.stringify([environmentId, threadId, resourceRef]),
          answer !== null && answerUrl !== null ? { file: answer, url: answerUrl } : null,
          refusedUrl,
        );
  if (shown !== kept) setKept(shown);
  const { onMissing } = props;
  const lookElsewhere = useEffectEvent(() => onMissing?.());
  const searching = refusal === "not-found" && onMissing !== undefined;
  const missing = searching && !resolved.isPending ? resolved.failure : null;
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
    if (resolved.error !== null && !searching) {
      return (
        <Pressable
          accessibilityRole="button"
          onPress={resolved.refresh}
          className="flex-1 items-center justify-center gap-1 px-6"
        >
          <Text className="text-center text-sm text-foreground-muted">{resolved.error}</Text>
          <Text className="font-t3-medium text-sm text-foreground">
            <T>Try again</T>
          </Text>
        </Pressable>
      );
    }
    if (answer !== null && connection._tag === "Some") {
      return (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-foreground-muted">
            <T>The file could not be opened.</T>
          </Text>
        </View>
      );
    }
    return <FilePreviewLoading message={gt`Loading file...`} />;
  }
  const { url } = shown;
  const { kind, sizeBytes, needsFullPage, missingParts } = shown.file;
  if (sizeBytes > INLINE_MAX_BYTES) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <Text className="text-center text-sm text-foreground-muted">
          {gt`This file is large (${{ size: formatAttachmentSize(sizeBytes, messages, locale) }}). Tap to open it.`}
        </Text>
      </View>
    );
  }
  if (needsFullPage) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <Text className="text-center text-sm text-foreground-muted">
          <T>
            This page needs its folder's files or the internet to look right. Open the page to see
            it.
          </T>
        </Text>
      </View>
    );
  }
  if (kind === "pdf") {
    return (
      <PdfPreview
        key={url}
        uri={url}
        refreshUri={async () => {
          setRefusedUrl(url);
          resolved.refresh();
          return null;
        }}
      />
    );
  }
  const attached = resourceRef._tag === "attachment";
  const page = (
    <JocaFilePage
      key={url}
      source={{ uri: url }}
      name={name}
      untrusted={kind === "html"}
      // An attached page came from anywhere, so its links stay closed.
      onOpenLink={
        kind === "html" && !attached
          ? (link) => void openInBrowser({ _tag: "url", url: link })
          : undefined
      }
    />
  );
  return missingParts ? (
    <View className="flex-1">
      {page}
      <Text className="border-t border-border px-3 py-1.5 text-xs text-foreground-muted">
        <T>
          Something is missing from this page: a file it uses was not found or cannot be shown here.
        </T>
      </Text>
    </View>
  ) : (
    page
  );
}
