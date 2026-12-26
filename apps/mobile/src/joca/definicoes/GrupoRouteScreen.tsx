import { type StaticScreenProps } from "@react-navigation/native";
import {
  jocaSettingsGroup,
  type JocaSettingsAccess,
  type JocaSettingsGroupId,
  type JocaSettingsSection,
  type JocaSettingsValue,
} from "@t3tools/client-runtime/state/joca-definicoes";
import { useAtomValue } from "@effect/atom-react";
import * as Equal from "effect/Equal";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useCallback, useRef } from "react";
import { type ScrollViewInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsRow } from "../../features/settings/components/SettingsRow";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { AppFechada } from "../avisos/AppFechada";
import { SearchTargets, useSearchTarget } from "./alvo";
import { EscolhasPorEnviar } from "./EscolhasPorEnviar";
import { areaSectionsOf, useJocaSettingsAccess } from "./acesso";
import { isSettingsGroupId } from "./grupos";
import { useSettingsGroupPageRows } from "./linhas";
import { settingsText } from "./pessoa";
import { changedPhoneRows, phoneRestorePatch } from "./repor";
import { JOCA_SETTINGS_RENDERERS } from "./seccoes";

function useRestoreGroup(group: JocaSettingsGroupId, access: JocaSettingsAccess) {
  const gt = useGT();
  const m = useMessages();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const { setThemeMode } = useAppearancePreferences();

  const rows = AsyncResult.isSuccess(preferences) ? changedPhoneRows(group, preferences.value) : [];
  const options = areaSectionsOf(group, access)
    .flatMap((section) => section.options)
    .filter(
      (option): option is JocaSettingsValue =>
        option.kind === "value" &&
        option.availability(access) === "available" &&
        !Equal.equals(option.read(access), option.defaultValue),
    );
  if (rows.length === 0 && options.length === 0) return null;

  const restore = async () => {
    const failed: string[] = [];
    // The system's light or dark comes back only through here; the saved choice alone keeps the old one.
    if (rows.some(({ keys }) => "themeMode" in keys)) setThemeMode("system");
    if (rows.length > 0) {
      const saved = await savePreferences(phoneRestorePatch(rows));
      if (saved._tag === "Failure") failed.push(...rows.map(({ label }) => m(label)));
    }
    for (const option of options) {
      try {
        await option.reset(access);
      } catch {
        failed.push(settingsText(option.title));
      }
    }
    if (failed.length === 0) return;
    Dialog.alert(
      gt`Some settings were not restored`,
      gt`Still changed: ${{ settings: failed.join(", ") }}. Try again.`,
    );
  };

  return () =>
    Dialog.confirm({
      title: gt`Restore default settings?`,
      message: gt`This will reset: ${{
        settings: [
          ...rows.map(({ label }) => m(label)),
          ...options.map(({ title }) => settingsText(title)),
        ].join(", "),
      }}.`,
      confirmText: gt`Restore defaults`,
      destructive: true,
      onConfirm: () => void restore(),
    });
}

function AreaSection({
  section,
  access,
  draw,
}: {
  readonly section: JocaSettingsSection;
  readonly access: JocaSettingsAccess;
  readonly draw: (section: JocaSettingsSection) => React.ReactNode;
}) {
  const gt = useGT();
  const waiting = section.options.every((option) => option.availability(access) !== "available");
  if (!waiting) return draw(section);
  return (
    <View className="gap-1 px-2">
      <Text textRole="label" className="font-joca-extrabold text-foreground">
        {settingsText(section.title)}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {settingsText(section.help)}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {gt`It shows here once this phone is connected to a computer.`}
      </Text>
    </View>
  );
}

export function GrupoRouteScreen({
  route,
}: StaticScreenProps<{ readonly groupId: string; readonly targetId?: string }>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const id = isSettingsGroupId(route.params.groupId) ? route.params.groupId : "general";
  const group = jocaSettingsGroup(id);
  const access = useJocaSettingsAccess();
  const pages = useSettingsGroupPageRows(id);
  const sections = areaSectionsOf(id, access);
  const restore = useRestoreGroup(id, access);
  const scroll = useRef<ScrollViewInstance | null>(null);
  const scrollTo = useCallback((y: number) => scroll.current?.scrollTo({ y, animated: true }), []);
  const { content, target } = useSearchTarget(route.params, scrollTo);

  return (
    <SettingsScreen
      title={settingsText(group.title)}
      actions={
        restore
          ? [
              {
                accessibilityLabel: gt`Restore defaults`,
                icon: "arrow.uturn.backward",
                onPress: restore,
              },
            ]
          : []
      }
    >
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <View ref={content} collapsable={false} className="gap-6 px-5 pt-4">
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {settingsText(group.help)}
          </Text>
          {id === "general" || id === "machines" ? <EscolhasPorEnviar /> : null}
          {id === "notifications" ? <AppFechada recuado /> : null}
          <SearchTargets target={target}>
            {pages.length > 0 ? (
              <SettingsSection>
                {pages.map(({ id: page, terms: _, ...row }) => (
                  <SettingsRow key={page} {...row} />
                ))}
              </SettingsSection>
            ) : null}
            {sections.map((section) => {
              const draw = JOCA_SETTINGS_RENDERERS[section.area];
              return draw === null ? null : (
                <Fragment key={section.id}>
                  <AreaSection section={section} access={access} draw={draw} />
                </Fragment>
              );
            })}
          </SearchTargets>
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}
