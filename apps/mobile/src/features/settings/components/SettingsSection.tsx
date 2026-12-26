import { createContext, use, type ComponentProps } from "react";
// JOCA: M-A6.3
import { Platform, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListSection } from "../../../components/ui/ListSection";

/**
 * Set while the Settings list is a split view's sidebar, naming the group open beside it. Like the
 * system Settings app, the sidebar lists plain rows and highlights that group instead of cards.
 */
export const SettingsSidebarContext = createContext<{ readonly selected: string | null } | null>(
  null,
);

export function SettingsSection(props: ComponentProps<typeof ListSection>) {
  // JOCA: M-A6.3
  if (!use(SettingsSidebarContext)) return <JocaSettingsListSection {...props} />;
  return (
    <View className="gap-1">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3 px-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            {props.titleIcon}
            {/* JOCA: M-A6.3 */}
            <JocaSettingsTitle title={props.title} />
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View>{props.children}</View>
      {props.footer ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}

// JOCA: M-A6.3
// Título de secção das Definições = `.settings-bloco-cabeca` do Joca (A6.6 na web, `design.css:219-222`):
// 13 px (`textRole="label"`), peso 800, cor do texto. O `ListSection` é partilhado com outros ecrãs, por
// isso o título desenha-se aqui e a lista recebe-o vazio; o resto (folgas, ícone, `trailing`) é o do T3.
function JocaSettingsTitle(props: { readonly title: string }) {
  return (
    <Text textRole="label" className="shrink font-joca-extrabold text-foreground">
      {props.title}
    </Text>
  );
}

// JOCA: M-A6.3
function JocaSettingsListSection(props: ComponentProps<typeof ListSection>) {
  if (!props.title) return <ListSection {...props} />;
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-3">
        <View
          className={
            Platform.OS === "android"
              ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
              : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
          }
        >
          {props.titleIcon}
          <JocaSettingsTitle title={props.title} />
        </View>
        {props.trailing}
      </View>
      <ListSection footer={props.footer}>{props.children}</ListSection>
    </View>
  );
}
