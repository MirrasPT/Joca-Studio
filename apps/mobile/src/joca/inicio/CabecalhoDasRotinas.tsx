import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { mudarGrupoDasRotinas } from "./rotinas";

/** The header of the routines' chats. It says when one waits for an answer, open or closed. */
export function CabecalhoDasRotinas(props: {
  readonly total: number;
  readonly waiting: number;
  readonly expanded: boolean;
  readonly pane: "screen" | "sidebar";
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  const muted = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";
  const titulo = gt`Routines`;
  const aEspera = props.waiting === 0 ? null : gt`${{ count: props.waiting }} waiting for you`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[titulo, aEspera, props.total].filter((part) => part !== null).join(", ")}
      accessibilityState={{ expanded: props.expanded }}
      className={cn("mt-1 min-h-11 flex-row items-center gap-2", sidebarPane ? "px-3" : "px-4")}
      onPress={() => mudarGrupoDasRotinas(props.expanded ? "closed" : "open")}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text
        className={cn(
          "shrink text-sm font-t3-medium",
          sidebarPane ? "text-drawer-foreground" : "text-foreground",
        )}
      >
        {titulo}
      </Text>
      <View className="flex-1" />
      {aEspera === null ? null : (
        <View className="shrink flex-row items-center gap-1.5">
          <View className="size-1.5 rounded-full bg-warning-foreground" />
          <Text
            className={cn(
              "shrink text-xs",
              sidebarPane ? "text-drawer-foreground" : "text-foreground",
            )}
          >
            {aEspera}
          </Text>
        </View>
      )}
      <Text className={cn("text-xs", muted)}>{props.total}</Text>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
        style={{ transform: [{ rotate: props.expanded ? "90deg" : "0deg" }] }}
      />
    </Pressable>
  );
}
