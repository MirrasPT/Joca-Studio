// Joca Studio — the bar of a bot's chat: the other bots, previous and next, and the swipe.
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, type ReactNode } from "react";
import { Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";

import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { cn } from "../../lib/cn";
import { PONTO_DO_BOT } from "./FolhaDosBots";
import { useTrocaDeBots } from "./troca";

export function TrocaDeBots(props: { readonly chat: ScopedThreadRef }) {
  const gt = useGT();
  const troca = useTrocaDeBots(props.chat);
  const fichas = useRef<ScrollViewInstance>(null);
  if (troca === null || troca.atual === null) return null;
  const aqui = threadKey(props.chat);
  const { anterior, seguinte, ir } = troca;
  return (
    <View className="flex-row items-center border-b border-header-border bg-header pl-3">
      <ScrollView
        ref={fichas}
        horizontal
        showsHorizontalScrollIndicator={false}
        className="min-w-0 flex-1"
        contentContainerClassName="gap-1.5"
      >
        {troca.bots.map((bot) => {
          const escolhido = threadKey(bot.ref) === aqui;
          const title = bot.title === "" ? gt`Bot` : bot.title;
          return (
            <Pressable
              key={bot.key}
              accessibilityRole="button"
              accessibilityState={{ selected: escolhido }}
              onPress={() => ir(bot.ref)}
              // Brings the open bot into view: the bar is new on every chat it goes to.
              onLayout={
                escolhido
                  ? (event) =>
                      fichas.current?.scrollTo({
                        x: Math.max(0, event.nativeEvent.layout.x - 24),
                        animated: false,
                      })
                  : undefined
              }
              className="h-12 justify-center active:opacity-70"
            >
              <View
                className={cn(
                  "min-h-8 max-w-48 flex-row items-center gap-1.5 rounded-full border px-3",
                  // Only the open one is filled: some themes paint `subtle-strong` like the bar.
                  escolhido ? "border-border bg-subtle" : "border-transparent",
                )}
              >
                <View className={cn("size-1.5 rounded-full", PONTO_DO_BOT[bot.state])} />
                <Text
                  textRole="label"
                  numberOfLines={1}
                  className={cn(
                    "shrink font-t3-medium",
                    escolhido ? "text-foreground" : "text-foreground-muted",
                  )}
                >
                  {title}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      <IconButton
        accessibilityLabel={gt`Previous bot`}
        icon="chevron.left"
        disabled={anterior === null}
        onPress={() => anterior !== null && ir(anterior)}
      />
      <IconButton
        accessibilityLabel={gt`Next bot`}
        icon="chevron.right"
        disabled={seguinte === null}
        onPress={() => seguinte !== null && ir(seguinte)}
      />
    </View>
  );
}

/** Around a chat's conversation: on a bot's, a swipe to the side goes to the next or previous. */
export function DeslizarEntreBots(props: {
  readonly chat: ScopedThreadRef;
  readonly children: ReactNode;
}) {
  const troca = useTrocaDeBots(props.chat);
  const gesture = usePanGesture({
    enabled: troca !== null && troca.atual !== null,
    activeOffsetX: [-30, 30],
    failOffsetY: [-15, 15],
    runOnJS: true,
    onDeactivate: (event) => {
      const { translationX: x, translationY: y, canceled } = event;
      if (canceled || Math.abs(x) < 60 || Math.abs(x) < 2 * Math.abs(y)) return;
      const alvo = x < 0 ? troca?.seguinte : troca?.anterior;
      if (alvo) troca?.ir(alvo);
    },
  });
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} className="flex-1">
        {props.children}
      </View>
    </GestureDetector>
  );
}
