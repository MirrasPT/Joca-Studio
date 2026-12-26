import {
  NAVIGATION_TAB_LABELS,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";
import { requireNativeView } from "expo";
import { msg, useGT, useMessages } from "gt-react-native";
import { CommonActions, useNavigation } from "@react-navigation/native";
import {
  Keyboard,
  processColor,
  useWindowDimensions,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useToolbarLayout } from "../../../components/ui/useToolbarLayout";
import { rootNavigationRef } from "../../../lib/rootNavigation";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { useAlgumAssistenteAEspera } from "../../../joca/assistentes/estadoAoVivo";
// JOCA: MOVEL-JOCA
import { settingsNavigationState } from "../../settings/settings-navigation";
// JOCA: MOVEL-JOCA
import {
  // JOCA: MOVEL-JOCA
  JOCA_SEPARADOR_ARQUIVO,
  // JOCA: MOVEL-JOCA
  jocaSeparadoresDaBarra,
  // JOCA: MOVEL-JOCA
  jocaSeparadorSelecionado,
  // JOCA: MOVEL-JOCA
  type JocaSeparadorExtra,
  // JOCA: MOVEL-JOCA
} from "../../../joca/navegacao/separadores";
import { androidWorkspaceNavigationColors } from "./android-workspace-navigation-colors";
import {
  androidWorkspaceTabNavigationState,
  type AndroidWorkspaceNavigationTab,
} from "./android-workspace-tabs";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useSoftKeyboardShowing } from "../../keyboard/useSoftKeyboardShowing";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useAndroidWorkspaceRoot } from "./AndroidWorkspaceTabsProvider";
import { useNavigationTabOrder, useHiddenNavigationTabs } from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsMetrics,
} from "./floating-workspace-tabs";

// Matches RAIL_WIDTH in the native rail.
export const ANDROID_WORKSPACE_RAIL_WIDTH = 72;

interface NativeNavigationProps extends ViewProps {
  readonly rail: boolean;
  readonly floating: boolean;
  readonly tabs: readonly string[];
  readonly tabTitles: Readonly<Record<string, string>>;
  readonly expandedTabTitles: Readonly<Record<string, string>>;
  readonly newThreadTitle: string;
  // JOCA: MOVEL-JOCA
  readonly selectedTab: AndroidWorkspaceNavigationTab | JocaSeparadorExtra;
  // JOCA: M-C10
  readonly labels: Readonly<Record<string, string>>;
  readonly dark: boolean;
  readonly textScale: number;
  readonly newEnabled: boolean;
  readonly safeAreaTop: number;
  readonly safeAreaBottom: number;
  readonly headerHeight: number;
  readonly containerColor: number;
  readonly selectedColor: number;
  readonly indicatorColor: number;
  readonly unselectedColor: number;
  readonly actionColor: number;
  readonly actionContentColor: number;
  /** The tabs that get a dot, each with what the dot says aloud. */
  readonly waitingTabs: Readonly<Record<string, string>>;
  readonly waitingColor: number;
  readonly onTabSelected: (
    // JOCA: MOVEL-JOCA
    event: NativeSyntheticEvent<{
      // JOCA: MOVEL-JOCA
      readonly tab: AndroidWorkspaceNavigationTab | JocaSeparadorExtra;
      // JOCA: MOVEL-JOCA
    }>,
  ) => void;
  readonly onNewThread: () => void;
  readonly onOverlayChange: (event: NativeSyntheticEvent<{ readonly overlay: boolean }>) => void;
}

const TAB_TITLES = {
  ...NAVIGATION_TAB_LABELS,
  threads: msg({ context: "navigation tab, list of chat threads" })`Chats`,
  settings: msg`Settings`,
  // JOCA: MOVEL-JOCA
  archive: msg({ context: "navigation tab, archived projects and chats" })`Archived`,
};

const NativeNavigation = requireNativeView<NativeNavigationProps>("T3WorkspaceNavigation");

// Joca Studio: os rótulos da barra nativa passam daqui, já traduzidos pelo plugin da língua (chaves `…Label`/`…Title`);
// o Kotlin usa `<tab>Label` e cai nos do T3 se faltar algum. A língua muda com recarga da app, logo basta lê-los uma vez.
function nativeColor(value: string) {
  const color = processColor(value);
  return typeof color === "number" ? color : 0;
}

export function AndroidWorkspaceNavigation(props: {
  readonly onNewThread: () => void;
  readonly rail?: boolean;
  readonly floating?: boolean;
  readonly fillWidth?: boolean;
  readonly paneWidth?: number;
  readonly onSelect?: () => void;
  /** The rail needs the whole workspace while it widens over the list. */
  readonly onOverlayChange?: (overlay: boolean) => void;
}) {
  const workspace = useWorkspaceTabs()!;
  const gt = useGT();
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const root = useAndroidWorkspaceRoot();
  const navigation = useNavigation();
  const assistantWaiting = useAlgumAssistenteAEspera();
  const insets = useSafeAreaInsets();
  const toolbar = useToolbarLayout();
  const connectionState = useWorkspaceConnectionState();
  const keyboardVisible = useSoftKeyboardShowing();
  const { layout } = useAdaptiveWorkspaceLayout();
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const { scale, fabSize } = useAndroidControlSizing();
  const window = useWindowDimensions();
  const rail = Boolean(props.rail);
  const floating = !rail && Boolean(props.floating);
  // JOCA: MOVEL-JOCA
  const tabs = jocaSeparadoresDaBarra([
    // JOCA: MOVEL-JOCA
    ...visibleNavigationTabs(order, hidden, rail ? 5 : 4),
    // JOCA: MOVEL-JOCA
    "settings" as const,
    // JOCA: MOVEL-JOCA
  ]);
  const { containerColor, indicatorColor, selectedColor, unselectedColor } =
    androidWorkspaceNavigationColors(colors, rail, floating);
  const selectedTab = selectedNavigationTab(
    order,
    workspace.state.selectedTab,
    root?.settingsOpen ?? false,
    hidden,
    rail ? 5 : 4,
  );
  // JOCA: MOVEL-JOCA
  const jocaSelectedTab = jocaSeparadorSelecionado(selectedTab, root?.settingsPage ?? null);
  // FloatingWorkspaceTabs starts the bar at the left inset, so a cutout narrows the room.
  const barWidth = floatingTabsBarWidth(props.paneWidth ?? window.width, insets.left);
  const metrics = floatingTabsMetrics(tabs.length, scale, fabSize, barWidth, props.fillWidth);
  if (!rail && keyboardVisible) return null;

  return (
    <View
      style={
        // The rail draws its own surface and pads the system bars; while open it spans the
        // workspace, so the rest of it must stay transparent.
        rail
          ? { flex: 1 }
          : floating
            ? undefined
            : { backgroundColor: containerColor, paddingBottom: insets.bottom }
      }
    >
      <NativeNavigation
        rail={rail}
        floating={floating}
        tabs={tabs}
        tabTitles={Object.fromEntries(tabs.map((tab) => [tab, m(TAB_TITLES[tab])]))}
        expandedTabTitles={{ pullRequests: gt`Pull requests` }}
        newThreadTitle={gt`New thread`}
        // JOCA: MOVEL-JOCA
        selectedTab={jocaSelectedTab}
        // JOCA: M-C10 — the rail's accessibility labels; tab titles come from the T3 props.
        labels={{
          closeRailLabel: gt`Close navigation rail`,
          expandRailLabel: gt`Expand navigation rail`,
          collapseRailLabel: gt`Collapse navigation rail`,
        }}
        dark={themeAppearance === "dark"}
        textScale={scale}
        newEnabled={connectionState.hasConnections}
        safeAreaTop={toolbar.paddingTop}
        safeAreaBottom={insets.bottom}
        headerHeight={toolbar.height}
        containerColor={nativeColor(containerColor)}
        selectedColor={nativeColor(selectedColor)}
        indicatorColor={nativeColor(indicatorColor)}
        unselectedColor={nativeColor(unselectedColor)}
        actionColor={nativeColor(colors["--color-primary"])}
        actionContentColor={nativeColor(colors["--color-primary-foreground"])}
        waitingTabs={
          assistantWaiting && selectedTab !== "assistants"
            ? { assistants: gt`Something is waiting for you` }
            : {}
        }
        waitingColor={nativeColor(colors["--color-warning-foreground"])}
        onTabSelected={(event) => {
          Keyboard.dismiss();
          const tab = event.nativeEvent.tab;
          // JOCA: MOVEL-JOCA (Archive is a shortcut to Settings › Archive, not a workspace tab)
          if (tab !== "settings" && tab !== JOCA_SEPARADOR_ARQUIVO) {
            // JOCA: MOVEL-JOCA
            workspace.dispatch({ type: "select", tab });
            // JOCA: MOVEL-JOCA
          }
          // Reset the root stack even when a nested settings navigator has focus.
          // The provider renders inside the root stack's layout, so the container's root state is
          // that stack's current state.
          const rootState = rootNavigationRef.getRootState();
          // Between list tabs over Home alone the reset changes nothing, but its new state object
          // still re-renders every screen that reads focus.
          const alreadyHome =
            tab !== "settings" &&
            // JOCA: MOVEL-JOCA — Archive opens Settings › Archive, so it must reset even from Home.
            tab !== JOCA_SEPARADOR_ARQUIVO &&
            rootState?.routes.length === 1 &&
            rootState.routes[0]?.name === "Home";
          if (root && rootState && !alreadyHome) {
            navigation.dispatch({
              ...CommonActions.reset(
                // JOCA: MOVEL-JOCA
                tab === JOCA_SEPARADOR_ARQUIVO
                  ? // JOCA: MOVEL-JOCA
                    settingsNavigationState(rootState, "SettingsArchive")
                  : // JOCA: MOVEL-JOCA
                    androidWorkspaceTabNavigationState(rootState, tab, layout.usesSplitView),
              ),
              target: root.key,
            });
          }
          props.onSelect?.();
        }}
        onNewThread={() => {
          Keyboard.dismiss();
          props.onNewThread();
        }}
        onOverlayChange={(event) => props.onOverlayChange?.(event.nativeEvent.overlay)}
        style={
          rail
            ? { flex: 1 }
            : floating
              ? {
                  width: metrics.pill + 2 * FLOATING_TABS.shadow,
                  height: metrics.height + 2 * FLOATING_TABS.shadow,
                }
              : { height: 80 * Math.max(1, scale) }
        }
      />
    </View>
  );
}

export function FloatingWorkspaceTabs(props: {
  readonly fillWidth?: boolean;
  readonly onNewThread: () => void;
  readonly paneWidth?: number;
  readonly onSelect?: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: Math.max(insets.left, FLOATING_TABS.edge) - FLOATING_TABS.shadow,
        right: 0,
        bottom: insets.bottom + FLOATING_TABS.bottom - FLOATING_TABS.shadow,
        alignItems: "flex-start",
      }}
    >
      <AndroidWorkspaceNavigation {...props} floating />
    </View>
  );
}
