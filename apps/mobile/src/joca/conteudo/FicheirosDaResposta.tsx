import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  elsewhereFolder,
  type FoundElsewhere,
  foundUnder,
  JOCA_FILES_SHOWN_AT_FIRST,
  rememberShownAsWritten,
  shownLaterKey,
  wasShownAsWritten,
} from "@t3tools/client-runtime/state/joca-conteudo";
import { useGT } from "gt-react-native";
import { createContext, type ReactNode, useContext, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { WorkspaceMutationIdContext } from "../../features/threads/workspaceMutationIdContext";
import { useCanReadPreviews } from "./abrir";
import {
  type AnswerFile,
  answerFilePath,
  answersShownLater,
  filesInAnswer,
  refForMatch,
} from "./ficheirosDaResposta.logica";
import { JocaPreviewCard } from "./Previa";

const ShownLaterContext = createContext<ReadonlySet<string>>(new Set());

/** Tells each answer below which of its files a later answer shows again. */
export function JocaAnswers(props: {
  readonly feed: Parameters<typeof answersShownLater>[0];
  readonly workspaceRoot: string | null | undefined;
  readonly children: ReactNode;
}) {
  const [shownLater, setShownLater] = useState<ReadonlySet<string>>(new Set());
  const next = answersShownLater(props.feed, props.workspaceRoot);
  // The same set while nothing moved, so a streamed update does not redraw every card.
  const same = next.size === shownLater.size && [...next].every((key) => shownLater.has(key));
  if (!same) setShownLater(next);
  return <ShownLaterContext value={same ? shownLater : next}>{props.children}</ShownLaterContext>;
}

export function JocaAnswerFiles(props: {
  readonly messageId: string;
  readonly text: string;
  readonly workspaceRoot: string | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onOpen: (href: string) => void;
  /** Where a linked file is when it is not where the link says; null when nowhere. */
  readonly findFile: (href: string) => Promise<string | null>;
}) {
  const shownLater = useContext(ShownLaterContext);
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const canRead = useCanReadPreviews(props.environmentId);
  if (!canRead) return null;
  const files = filesInAnswer(props.text, props.workspaceRoot);
  if (files.length === 0) return null;
  const hidden = files.length - JOCA_FILES_SHOWN_AT_FIRST;
  return (
    <View className="mt-1 items-start">
      {(expanded ? files : files.slice(0, JOCA_FILES_SHOWN_AT_FIRST)).map((file) => (
        <AnswerFileCard
          key={answerFilePath(file)}
          file={file}
          environmentId={props.environmentId}
          threadId={props.threadId}
          workspaceRoot={props.workspaceRoot}
          replaced={shownLater.has(shownLaterKey(props.messageId, answerFilePath(file)))}
          onOpen={() => props.onOpen(file.href)}
          findFile={props.findFile}
        />
      ))}
      {hidden > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          className="min-h-11 justify-center px-2 active:opacity-70"
        >
          <Text className="text-sm text-foreground-muted">
            {expanded ? gt`Show less` : gt`Show ${{ count: hidden }} more`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function AnswerFileCard(props: {
  readonly file: AnswerFile;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
  readonly replaced: boolean;
  readonly onOpen: () => void;
  readonly findFile: (href: string) => Promise<string | null>;
}) {
  const gt = useGT();
  const { file, findFile } = props;
  const workspaceRevision = useContext(WorkspaceMutationIdContext);
  // Where the file was found when it was not where the answer says.
  const [found, setFound] = useState<FoundElsewhere | null>(null);
  const match = foundUnder(found, workspaceRevision);
  const searches = useRef(0);
  const writtenKey = JSON.stringify([props.environmentId, props.threadId, answerFilePath(file)]);
  const lookElsewhere = async () => {
    const search = ++searches.current;
    const other = wasShownAsWritten(writtenKey)
      ? null
      : await findFile(file.href).catch(() => null);
    // The written file can turn up while another is being looked for.
    const path = wasShownAsWritten(writtenKey) ? null : other;
    if (search === searches.current) setFound({ revision: workspaceRevision, path });
  };
  const folder = elsewhereFolder(match, answerFilePath(file), props.workspaceRoot);
  return (
    <JocaPreviewCard
      environmentId={props.environmentId}
      threadId={props.threadId}
      resourceRef={match ? refForMatch(match) : file.resourceRef}
      name={file.name}
      kind={file.kind}
      {...(folder === null ? {} : { detail: gt`Found in ${{ folder }}` })}
      replaced={props.replaced}
      onOpen={props.onOpen}
      onMissing={match === undefined ? () => void lookElsewhere() : undefined}
      onShown={match ? undefined : () => rememberShownAsWritten(writtenKey)}
    />
  );
}
