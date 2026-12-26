import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import {
  buildThumbnailCacheKey,
  canGoBack,
  canGoUp,
  createInitialExplorerState,
  currentExplorerLocation,
  formatJocaFileDate,
  formatJocaFileSize,
  type JocaExplorerLocation,
  type JocaFiles,
  jocaFileChatReference,
  jocaFilesCopy,
  jocaFilesErrorText,
  jocaFilesOrderNotice,
  jocaFilesRootLabel,
  joinJocaFilesPath,
  locationsEqual,
  navigateBack,
  navigateToLocation,
  navigateUp,
  rootRefKey,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import type {
  EnvironmentId,
  JocaFileEntry,
  JocaFileRootInfo,
  JocaFileRootRef,
} from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import { Alert, Image, Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { environmentPresentations } from "../../state/presentation";
import { appendComposerDraftText, getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { linguaDaSessao } from "../i18n/texto";
import { jocaFilesFor, thumbnailCache } from "./api";
import { useMobileFolder, useMobileRoots } from "./useMobileFolder";

const THUMBNAIL_SIZE = 96;
// Rows that only fly past while scrolling ask for nothing.
const THUMBNAIL_DELAY_MS = 120;

const isFolder = (entry: JocaFileEntry) =>
  entry.kind === "directory" || entry.symlinkTargetKind === "directory";

const iconOf = (entry: JocaFileEntry) => {
  if (isFolder(entry)) return "folder.fill";
  if (entry.thumbnailKind === "image") return "photo";
  if (entry.thumbnailKind === "video") return "play";
  return entry.thumbnailKind === "pdf" ? "doc.text" : "doc";
};

function EntryThumbnail(props: {
  readonly environmentId: EnvironmentId;
  readonly rootRef: JocaFileRootRef;
  readonly entry: JocaFileEntry;
  readonly files: JocaFiles;
}) {
  const { entry, environmentId, files, rootRef } = props;
  const key = buildThumbnailCacheKey({
    environmentId,
    rootKey: rootRefKey(rootRef),
    path: entry.path,
    modifiedAtMs: entry.modifiedAtMs,
    sizeBytes: entry.sizeBytes,
    maxSize: THUMBNAIL_SIZE,
  });
  // The list recycles rows, so a picture counts only for the file it was loaded for.
  const [loaded, setLoaded] = useState<{ readonly key: string; readonly url: string } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the thumbnail while the row is on screen
  useEffect(() => {
    if (entry.thumbnailKind === "none" || entry.thumbnailKind === "pdf") return;
    const leaving = new AbortController();
    const timer = setTimeout(() => {
      thumbnailCache
        .getOrLoad(
          key,
          async (signal) => {
            const { dataUrl } = await files.getThumbnail(
              { rootRef, path: entry.path, maxSize: THUMBNAIL_SIZE },
              signal,
            );
            return dataUrl === undefined ? null : { url: dataUrl, byteLength: dataUrl.length };
          },
          leaving.signal,
        )
        .then(
          (found) => {
            if (!leaving.signal.aborted && found !== null) setLoaded({ key, url: found.url });
          },
          // The icon stays.
          () => undefined,
        );
    }, THUMBNAIL_DELAY_MS);
    return () => {
      leaving.abort();
      clearTimeout(timer);
    };
  }, [entry.path, entry.thumbnailKind, files, key, rootRef]);

  return loaded?.key === key ? (
    <Image
      source={{ uri: loaded.url }}
      accessibilityElementsHidden
      className="h-9 w-9 rounded-md bg-subtle"
      resizeMode="cover"
    />
  ) : (
    <View className="h-9 w-9 items-center justify-center rounded-md bg-subtle">
      <SymbolView
        name={iconOf(entry)}
        size={18}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </View>
  );
}

function PlaceChip(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly onLongPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      className={cn(
        "rounded-lg px-3 py-2",
        props.selected ? "bg-thread-selected" : "bg-subtle",
        props.disabled && "opacity-50",
      )}
    >
      <Text
        className={cn(
          "text-xs font-t3-medium",
          props.selected ? "text-thread-selected-foreground" : "text-foreground-secondary",
        )}
        numberOfLines={1}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function NavigationButton(props: {
  readonly name: "chevron.left" | "chevron.up";
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={6}
      className={cn("rounded-md p-2", props.disabled && "opacity-35")}
    >
      <SymbolView
        name={props.name}
        size={16}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </Pressable>
  );
}

export function JocaMobileFileExplorer(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  /** The conversation that receives files; null hides "Send to chat". */
  readonly composerDraftKey: string | null;
  /** Changes when the screen's own refresh button is pressed. */
  readonly revision: number;
  readonly onSelectFile: (path: string) => void;
  readonly bottomPadding?: number;
}) {
  const headerInset = useContentTopInset();
  const bottomInset = useContentBottomInset();
  const locale = linguaDaSessao();
  const copy = jocaFilesCopy(locale);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const home: JocaExplorerLocation = {
    environmentId: props.environmentId,
    rootRef: { kind: "project", cwd: props.cwd },
    path: "",
  };
  const [state, setState] = useState(() => createInitialExplorerState(home));
  const [refreshes, setRefreshes] = useState(0);
  const refresh = () => setRefreshes((count) => count + 1);
  const location = currentExplorerLocation(state);
  const { environmentId, rootRef } = location;
  const atHome = environmentId === props.environmentId;
  const files = jocaFilesFor(environmentId);
  const { roots, replaceRoot } = useMobileRoots(
    files,
    environmentId,
    atHome ? props.cwd : null,
    props.projectName,
  );
  const root = roots.find((item) => rootRefKey(item.rootRef) === rootRefKey(rootRef));
  const { listing, entries, failure, moreFailure, isPending, loadMore } = useMobileFolder(
    files,
    state,
    `${props.revision}:${refreshes}`,
  );

  // Answers and native alerts arrive late: they act only while the person is still in this place.
  const shown = useRef(location);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets late answers see the place on screen
  useEffect(() => {
    shown.current = location;
  });
  const stillHere = () => locationsEqual(shown.current, location);
  const machineRequest = useRef(0);
  const machineLabel = presentations.get(environmentId)?.entry.target.label ?? environmentId;
  const machine = presentations.size > 1 ? copy.machineNote(machineLabel) : null;

  const go = (target: Partial<JocaExplorerLocation>) =>
    setState((current) => navigateToLocation(current, { ...location, ...target }));
  const showFailure = (title: string, cause: unknown) =>
    Alert.alert(title, jocaFilesErrorText(cause, copy));
  const absolutePath = (entry: JocaFileEntry) =>
    joinJocaFilesPath(listing?.displayPath ?? props.cwd, entry.name);

  const setAccess = (target: JocaFileRootInfo, authorized: boolean) => {
    if (target.rootRef.kind !== "host" || !stillHere()) return;
    files.authorizeRoot({ rootId: target.rootRef.rootId, authorized }).then(
      (result) => {
        replaceRoot(environmentId, result.root);
        refresh();
        if (authorized && stillHere()) go({ rootRef: result.root.rootRef, path: "" });
      },
      (cause: unknown) => showFailure(authorized ? copy.allow : copy.stopAccess, cause),
    );
  };

  const selectRoot = (target: JocaFileRootInfo) => {
    if (target.authorized) {
      go({ rootRef: target.rootRef, path: "" });
      return;
    }
    Alert.alert(
      copy.allowQuestion(jocaFilesRootLabel(target, copy)),
      [copy.allowExplanation(target.displayPath), machine].filter(Boolean).join("\n\n"),
      [
        { text: copy.cancel, style: "cancel" },
        { text: copy.allow, onPress: () => setAccess(target, true) },
      ],
    );
  };

  const offerToStopAccess = (target: JocaFileRootInfo) => {
    if (target.rootRef.kind !== "host" || !target.authorized) return;
    const where = [target.displayPath, machine].filter(Boolean).join("\n\n");
    Alert.alert(jocaFilesRootLabel(target, copy), where, [
      { text: copy.cancel, style: "cancel" },
      { text: copy.stopAccess, style: "destructive", onPress: () => setAccess(target, false) },
    ]);
  };

  const selectMachine = (target: EnvironmentId) => {
    // Choosing again, or moving elsewhere, makes an earlier machine's late answer void.
    machineRequest.current += 1;
    const request = machineRequest.current;
    if (target === environmentId) return;
    if (target === props.environmentId) {
      setState((current) => navigateToLocation(current, home));
      return;
    }
    jocaFilesFor(target)
      .listRoots({})
      .then(
        (result) => {
          if (request !== machineRequest.current || !stillHere()) return;
          const available = result.roots.filter((item) => item.available);
          const first = available.find((item) => item.authorized) ?? available[0];
          if (first === undefined) Alert.alert(copy.notReady);
          else go({ environmentId: target, rootRef: first.rootRef, path: "" });
        },
        (cause: unknown) => {
          if (request === machineRequest.current) showFailure(copy.machines, cause);
        },
      );
  };

  const open = (entry: JocaFileEntry) => {
    if (entry.appData) Alert.alert(copy["app-data"]);
    else if (isFolder(entry)) go({ path: entry.path });
    else if (!atHome) Alert.alert(copy.otherMachineOpen);
    else props.onSelectFile(rootRef.kind === "project" ? entry.path : absolutePath(entry));
  };

  const sendToChat = (entry: JocaFileEntry) => {
    const draftKey = props.composerDraftKey;
    if (draftKey === null) return;
    const reference = jocaFileChatReference({
      resourceRef: { rootRef, path: entry.path },
      displayPath: absolutePath(entry),
      otherMachine: atHome ? null : machineLabel,
      copy,
    });
    const separator = /(^|\s)$/.test(getComposerDraftSnapshot(draftKey).text) ? "" : " ";
    appendComposerDraftText(draftKey, `${separator}${reference} `);
    Alert.alert(copy.sentToChat(entry.name));
  };

  const orderNotice = jocaFilesOrderNotice(listing, state.sortBy, copy);

  const places = (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="shrink-0 grow-0 border-b border-border/50"
        contentContainerClassName="items-center gap-1.5 px-3 py-2"
      >
        {roots.map((item) => (
          <PlaceChip
            key={item.id}
            label={jocaFilesRootLabel(item, copy)}
            selected={item === root}
            disabled={!item.available}
            onPress={() => selectRoot(item)}
            onLongPress={() => offerToStopAccess(item)}
          />
        ))}
        {presentations.size > 1
          ? [...presentations].map(([id, machine]) => (
              <PlaceChip
                key={id}
                label={machine.entry.target.label}
                selected={id === environmentId}
                disabled={machine.connection.phase !== "connected"}
                onPress={() => selectMachine(id)}
              />
            ))
          : null}
      </ScrollView>

      <View className="flex-row items-center gap-1 border-b border-border/50 px-2 py-1">
        <NavigationButton
          name="chevron.left"
          label={copy.back}
          disabled={!canGoBack(state)}
          onPress={() => setState(navigateBack)}
        />
        <NavigationButton
          name="chevron.up"
          label={copy.up}
          disabled={!canGoUp(state)}
          onPress={() => setState(navigateUp)}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="items-center"
        >
          {listing?.breadcrumbs.map((crumb, index) => (
            <Pressable
              key={crumb.path}
              accessibilityRole="button"
              onPress={() => go({ path: crumb.path })}
              className="flex-row items-center py-2"
            >
              {index > 0 ? <Text className="px-1 text-xs text-foreground-tertiary">/</Text> : null}
              <Text className="text-xs font-t3-medium text-foreground-secondary">
                {index === 0 && root !== undefined ? jocaFilesRootLabel(root, copy) : crumb.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      {orderNotice === null || failure !== null ? null : (
        <Text className="px-4 pt-2 text-xs text-foreground-muted">{orderNotice}</Text>
      )}
    </View>
  );

  // Keep the list as direct screen content so UIKit can apply header insets.
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      nestedScrollEnabled={false}
      contentInset={{ top: headerInset, bottom: bottomInset }}
      alwaysBounceVertical
      className="flex-1"
      ListHeaderComponent={places}
      data={entries}
      keyExtractor={(entry) => entry.path}
      estimatedItemSize={56}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustsScrollIndicatorInsets
      recycleItems
      extraData={{ files, listing, location }}
      onEndReached={() => {
        if (moreFailure === null) loadMore();
      }}
      onEndReachedThreshold={0.5}
      contentContainerStyle={{
        paddingVertical: 6,
        paddingBottom: 16 + (props.bottomPadding ?? 0),
      }}
      refreshControl={
        <RefreshControl refreshing={isPending && entries.length > 0} onRefresh={refresh} />
      }
      renderItem={({ item }) => (
        <View className="flex-row items-center gap-2 px-4 py-1.5">
          <Pressable
            accessibilityRole="button"
            onPress={() => open(item)}
            className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-75"
          >
            <EntryThumbnail
              environmentId={environmentId}
              rootRef={rootRef}
              entry={item}
              files={files}
            />
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
                {item.name}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {item.appData
                  ? copy["app-data"]
                  : [
                      formatJocaFileSize(item.sizeBytes, locale),
                      formatJocaFileDate(item.modifiedAtMs, locale),
                    ]
                      .filter((text) => text !== "")
                      .join(" · ")}
              </Text>
            </View>
          </Pressable>
          {props.composerDraftKey === null || item.appData ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.sendToChat}
              onPress={() => sendToChat(item)}
              hitSlop={6}
              className="rounded-lg p-2 active:opacity-75"
            >
              <SymbolView
                name="plus.bubble"
                size={16}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </Pressable>
          )}
        </View>
      )}
      ListFooterComponent={
        moreFailure === null ? null : (
          <View className="items-start gap-3 px-4 py-4">
            <Text className="text-sm text-foreground">
              {jocaFilesErrorText(moreFailure.cause, copy)}
            </Text>
            <Button label={copy.retry} tone="secondary" onPress={loadMore} />
          </View>
        )
      }
      ListEmptyComponent={
        <View className="items-start gap-3 px-4 py-6">
          {failure !== null ? (
            <>
              <Text className="text-sm text-foreground">
                {jocaFilesErrorText(failure.cause, copy)}
              </Text>
              {root !== undefined && !root.authorized ? (
                <Button label={copy.allow} tone="secondary" onPress={() => selectRoot(root)} />
              ) : (
                <Button label={copy.retry} tone="secondary" onPress={refresh} />
              )}
            </>
          ) : isPending ? (
            <AppActivityIndicator size="small" />
          ) : (
            <Text className="text-xs text-foreground-muted">{copy.emptyFolder}</Text>
          )}
        </View>
      }
    />
  );
}
