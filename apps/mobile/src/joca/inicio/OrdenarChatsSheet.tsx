// Joca Studio — BARRA-CHATS: a folha «Ordenar chats de …», aberta pelo toque longo num chat do
// Início → «Organizar chats…». Só os chats normais dessa pasta, cada um com uma pega para arrastar
// (como a folha do T3) e «Mover para cima/baixo» pela acessibilidade; largar grava a ordem manual.
// Nada se arrasta na lista do Início: o toque longo no cabeçalho do projeto continua a ser arquivar.
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  jocaChaveDoChat,
  type JocaDestinoNaPasta,
} from "@t3tools/client-runtime/state/joca-pastas";
import { T, useGT } from "gt-react-native";
import { useMemo, useRef, useState } from "react";
import { Animated, Modal, ScrollView, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { deriveThreadArrangementSizing } from "../../lib/layout";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { steadyNavigationThreadShellsAtom, steadyShellsHoldingAtom } from "../../state/threads";
import { jocaTituloDoChat } from "../i18n/tituloDoChat";
import {
  jocaChatsDaPasta,
  jocaOrdenarPastaAtom,
  jocaPastasDoInicioAtom,
  jocaPlanoDoMovimento,
  useJocaMoverNaPasta,
} from "./ordenarChats";

type Destino = { readonly alvo: string; readonly lado: "before" | "after"; readonly linha: number };

function Pega(props: {
  readonly title: string;
  readonly disabled: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly onStart: () => void;
  readonly onMove: (translation: number) => void;
  readonly onEnd: (cancelled: boolean) => void;
  readonly onStep: (direction: "up" | "down") => void;
}) {
  const gt = useGT();
  const latest = useRef(props);
  /* oxlint-disable react/refs -- The pan gesture captures its callbacks once per `disabled` change; they read the latest handlers when native gesture events fire. */
  latest.current = props;
  const gesture = useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
      Gesture.Pan()
        .enabled(!props.disabled)
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onStart(() => latest.current.onStart())
        .onUpdate((event) => latest.current.onMove(event.translationY))
        .onEnd((event) => latest.current.onMove(event.translationY))
        .onFinalize((_, success) => latest.current.onEnd(!success)),
    [props.disabled, latest],
  );
  /* oxlint-enable react/refs */
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt`Reorder ${{ title: props.title }}`}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          ...(props.canMoveUp ? [{ name: "decrement", label: gt`Move up` }] : []),
          ...(props.canMoveDown ? [{ name: "increment", label: gt`Move down` }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (props.disabled) return;
          if (nativeEvent.actionName === "decrement" && props.canMoveUp) props.onStep("up");
          if (nativeEvent.actionName === "increment" && props.canMoveDown) props.onStep("down");
        }}
        style={{
          width: 48,
          height: 48,
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.3 : 1,
        }}
      >
        <SymbolView
          name="line.3.horizontal"
          size={22}
          tintColorClassName="accent-foreground-muted"
        />
      </View>
    </GestureDetector>
  );
}

function Folha(props: { readonly scopeKey: string; readonly onClose: () => void }) {
  const gt = useGT();
  const { appearance } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  const { rowHeight } = deriveThreadArrangementSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const { pastas, environmentId } = useAtomValue(jocaPastasDoInicioAtom);
  const shells = useAtomValue(steadyNavigationThreadShellsAtom);
  const holding = useAtomValue(steadyShellsHoldingAtom);
  const reordenaveis = useAtomValue(threadListEnvironmentsAtom).activeReorderEnvironmentIds;
  const pasta = pastas.find((candidate) => candidate.scopeKey === props.scopeKey);
  const chats = useMemo(
    () => (pasta === undefined ? [] : jocaChatsDaPasta(pasta, shells, environmentId)),
    [pasta, shells, environmentId],
  );
  const mover = useJocaMoverNaPasta();
  const [ocupado, setOcupado] = useState(false);
  const [arrastado, setArrastado] = useState<{ chave: string; de: number } | null>(null);
  const [destino, setDestino] = useState<Destino | null>(null);
  // The gesture may end before the last move renders: the drop reads the latest target here.
  const ultimoDestino = useRef<Destino | null>(null);
  const [translateY] = useState(() => new Animated.Value(0));

  const podeMover = (chat: EnvironmentThreadShell, passo: JocaDestinoNaPasta) =>
    jocaPlanoDoMovimento({ chats, movido: jocaChaveDoChat(chat), destino: passo, reordenaveis }) !==
    null;
  const executar = (chat: EnvironmentThreadShell, passo: JocaDestinoNaPasta) => {
    setOcupado(true);
    void mover(chat, passo).finally(() => setOcupado(false));
  };
  /** The chat under the dragged one's centre, above or below it; null where nothing moves. */
  const destinoDe = (de: number, translation: number): Destino | null => {
    const centro = de * rowHeight + rowHeight / 2 + translation;
    const alvo = Math.max(0, Math.min(chats.length - 1, Math.floor(centro / rowHeight)));
    const lado = centro < alvo * rowHeight + rowHeight / 2 ? "before" : "after";
    if (
      alvo === de ||
      (lado === "before" && alvo === de + 1) ||
      (lado === "after" && alvo === de - 1)
    )
      return null;
    return {
      alvo: jocaChaveDoChat(chats[alvo]!),
      lado,
      linha: alvo * rowHeight + (lado === "after" ? rowHeight : 0),
    };
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider style={{ flex: 1 }}>
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }}>
              <SheetHeader
                presentation="inline"
                title={gt`Arrange threads in ${{ project: pasta?.title ?? "" }}`}
                onClose={props.onClose}
                accessibilityLabel={gt`Close arrange threads`}
              />
              <Text className="px-5 pb-3 text-sm text-foreground-muted">
                <T>Drag to reorder. Changes save when you drop.</T>
              </Text>
              <ScrollView scrollEnabled={arrastado === null} className="flex-1">
                <View style={{ height: chats.length * rowHeight }}>
                  {chats.map((chat, indice) => {
                    const chave = jocaChaveDoChat(chat);
                    const levantado = arrastado?.chave === chave;
                    return (
                      <Animated.View
                        key={chave}
                        className="flex-row items-center border-b border-border-subtle bg-screen px-5"
                        style={{
                          position: "absolute",
                          left: 0,
                          right: 0,
                          top: indice * rowHeight,
                          height: rowHeight,
                          zIndex: levantado ? 1 : 0,
                          opacity: levantado ? 0.85 : 1,
                          transform: levantado ? [{ translateY }] : [],
                        }}
                      >
                        <Text numberOfLines={2} className="flex-1 text-base">
                          {jocaTituloDoChat(chat.title)}
                        </Text>
                        <Pega
                          title={chat.title}
                          disabled={ocupado || holding || !reordenaveis.has(chat.environmentId)}
                          canMoveUp={podeMover(chat, "up")}
                          canMoveDown={podeMover(chat, "down")}
                          onStep={(passo) => executar(chat, passo)}
                          onStart={() => {
                            translateY.setValue(0);
                            setArrastado({ chave, de: indice });
                            ultimoDestino.current = null;
                            setDestino(null);
                          }}
                          onMove={(translation) => {
                            translateY.setValue(translation);
                            const seguinte = destinoDe(indice, translation);
                            ultimoDestino.current = seguinte;
                            setDestino((atual) =>
                              atual?.alvo === seguinte?.alvo && atual?.lado === seguinte?.lado
                                ? atual
                                : seguinte,
                            );
                          }}
                          onEnd={(cancelled) => {
                            const final = cancelled ? null : ultimoDestino.current;
                            ultimoDestino.current = null;
                            setArrastado(null);
                            setDestino(null);
                            translateY.setValue(0);
                            if (final !== null)
                              executar(chat, { alvo: final.alvo, lado: final.lado });
                          }}
                        />
                      </Animated.View>
                    );
                  })}
                  {destino !== null ? (
                    <View
                      pointerEvents="none"
                      className="absolute left-5 right-5 bg-primary"
                      style={{ top: destino.linha - 1, height: 2, zIndex: 2 }}
                    />
                  ) : null}
                </View>
              </ScrollView>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** Mounted by Home; open while `jocaOrdenarPastaAtom` names a folder. */
export function OrdenarChatsSheet() {
  const aberta = useAtomValue(jocaOrdenarPastaAtom);
  return aberta === null ? null : (
    <Folha
      scopeKey={aberta.scopeKey}
      onClose={() => appAtomRegistry.set(jocaOrdenarPastaAtom, null)}
    />
  );
}
