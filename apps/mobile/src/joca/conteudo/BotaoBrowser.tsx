import type { ChatAttachment, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { useThreadSelection } from "../../state/use-thread-selection";
import { type JocaBrowserTarget, useCanReadPreviews, useOpenInJocaBrowser } from "./abrir";

/** "Open in Joca Browser". `overlay` reads over a picture. */
export function JocaBrowserButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly target: JocaBrowserTarget;
  readonly overlay?: boolean;
  /** Matches the small controls above a page the assistant drew. */
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const open = useOpenInJocaBrowser(props.environmentId, props.threadId);
  const canRead = useCanReadPreviews(props.environmentId);
  const [opening, setOpening] = useState(false);
  if (props.target._tag !== "page" && props.target._tag !== "url" && !canRead) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open in Joca Browser`}
      accessibilityState={{ disabled: opening, busy: opening }}
      disabled={opening}
      hitSlop={props.overlay || props.compact ? 8 : 0}
      className={cn(
        "items-center justify-center",
        props.overlay
          ? "size-8 rounded-full bg-black/60 active:opacity-70"
          : props.compact
            ? "size-7 rounded-full border border-border/60 bg-card/80"
            : "size-11 rounded-lg active:bg-subtle",
      )}
      onPress={() => {
        setOpening(true);
        void open(props.target).finally(() => setOpening(false));
      }}
    >
      {props.overlay ? (
        <SymbolView name="globe" size={16} tintColor="#ffffff" type="monochrome" />
      ) : (
        <SymbolView
          name="globe"
          size={props.compact ? 12 : 18}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      )}
    </Pressable>
  );
}

/** A picture, video or sound with the button on its corner. */
export function JocaMediaCorner(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly target: JocaBrowserTarget;
  /** Keeps the corner on a picture narrower than the message. */
  readonly fit?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View className={props.fit ? "max-w-full self-start" : undefined}>
      {props.children}
      <View className="absolute top-2 right-2">
        <JocaBrowserButton
          overlay
          environmentId={props.environmentId}
          threadId={props.threadId}
          target={props.target}
        />
      </View>
    </View>
  );
}

export function JocaAttachmentCorner(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly children: ReactNode;
}) {
  const { selectedThread } = useThreadSelection();
  const { attachment } = props;
  if (!selectedThread) return props.children;
  return (
    <JocaMediaCorner
      environmentId={props.environmentId}
      threadId={selectedThread.id}
      target={{
        _tag: "attachment",
        attachmentId: attachment.id,
        fileName: attachment.name,
        mimeType: attachment.mimeType,
      }}
    >
      {props.children}
    </JocaMediaCorner>
  );
}
