import { useNavigation } from "@react-navigation/native";
import {
  type JocaListedAssistant,
  jocaEmptyAssistantsList,
} from "@t3tools/client-runtime/state/joca-assistentes";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { cn } from "../../lib/cn";
import { useAbrirAssistente } from "./abrir";
import { useWorkspaceState } from "../../state/workspace";
import { useListaDosAssistentes } from "./dados";
import { COR_DO_ESTADO, TEXTO_DO_ESTADO, useEstadoDoAssistente } from "./estadoAoVivo";
import { ImagemDoAssistente } from "./ImagemDoAssistente";

/** The Assistants tab: one row per assistant, from every machine. */
export function ListaDeAssistentes() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const lista = useListaDosAssistentes();
  const { severalMachines, assistants } = lista;
  const { state: ligacoes } = useWorkspaceState();
  // While the app is still reaching its machines, it does not know that none is there.
  const aLigar = ligacoes.isLoadingConnections || ligacoes.connectionState === "connecting";
  const resposta = jocaEmptyAssistantsList(lista);
  const vazia = aLigar && resposta === "disconnected" ? "loading" : resposta;
  const criar = () => navigation.navigate("JocaAssistenteNovo");

  return (
    <SettingsScreen
      title={gt`Assistants`}
      workspaceRoot
      actions={
        assistants.length === 0
          ? []
          : [{ accessibilityLabel: gt`Create assistant`, icon: "plus", onPress: criar }]
      }
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="px-4 pt-4"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {assistants.length > 0 ? (
          <ListSection separated>
            {assistants.map((item) => (
              <LinhaDoAssistente
                key={`${item.environmentId}:${item.assistant.id}`}
                item={item}
                showMachine={severalMachines}
              />
            ))}
          </ListSection>
        ) : vazia === "loading" ? (
          <View
            accessible
            accessibilityLabel={gt`Loading assistants`}
            className="items-center py-12"
          >
            <AppActivityIndicator />
          </View>
        ) : vazia === "failed" ? (
          <EmptyState
            variant="plain"
            title={gt`Couldn't read the assistants`}
            detail={gt`The machine didn't answer. The list shows up when it does.`}
          />
        ) : vazia === "disconnected" ? (
          <EmptyState
            variant="plain"
            title={gt`No machine is connected`}
            detail={gt`Your assistants show up when a machine is connected.`}
          />
        ) : (
          <EmptyState
            variant="plain"
            title={gt`You have no assistants yet`}
            detail={gt`An assistant has its own chat, folder and memory, and works while you do other things.`}
            actionLabel={gt`Create assistant`}
            onAction={criar}
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function LinhaDoAssistente(props: {
  readonly item: JocaListedAssistant;
  readonly showMachine: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const abrir = useAbrirAssistente();
  const { assistant, environmentId, machine, connected } = props.item;
  const estado = useEstadoDoAssistente(props.item);
  const cor = COR_DO_ESTADO[estado];
  const situacao =
    estado === "moved" && assistant.moved?.kind === "left" && assistant.moved.unreadable !== true
      ? assistant.moved.unconfirmed === true
        ? gt`We don't know if it arrived on ${{ machine: assistant.moved.machine }}`
        : gt`Moved to ${{ machine: assistant.moved.machine }}`
      : m(TEXTO_DO_ESTADO[estado]);
  const detalhe = [situacao, ...(props.showMachine ? [machine] : [])].join(" · ");
  const preparar = estado === "preparing";
  const opcoes = gt`Options for ${{ name: assistant.name }}`;
  const abrirChat = () => void abrir({ environmentId, assistant, connected });

  return (
    <View className="flex-row items-center">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${assistant.name}, ${detalhe}`}
        accessibilityState={{ disabled: preparar }}
        disabled={preparar}
        onPress={abrirChat}
        className={cn(
          "min-h-18 min-w-0 flex-1 flex-row items-center gap-3 py-3 pl-4 active:opacity-60",
          !connected && "opacity-60",
        )}
      >
        <ImagemDoAssistente environmentId={environmentId} assistant={assistant} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" className="font-t3-medium text-foreground" numberOfLines={2}>
            {assistant.name}
          </Text>
          <View className="flex-row items-center gap-1.5">
            {cor === undefined ? null : <View className={cn("size-2 rounded-full", cor)} />}
            <Text
              textRole="footnote"
              className="min-w-0 shrink text-foreground-muted"
              numberOfLines={2}
            >
              {detalhe}
            </Text>
          </View>
        </View>
      </Pressable>
      <Menu
        accessible
        accessibilityLabel={opcoes}
        accessibilityRole="button"
        isAnchoredToRight
        actions={[
          { id: "chat", title: gt`Open chat`, attributes: { disabled: preparar } },
          { id: "editar", title: gt`Edit` },
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "chat") abrirChat();
          else {
            navigation.navigate("JocaAssistente", { environmentId, assistantId: assistant.id });
          }
        }}
      >
        <View className="size-12 items-center justify-center">
          <SymbolView name="ellipsis" size={20} tintColorClassName="accent-icon-muted" />
        </View>
      </Menu>
    </View>
  );
}
