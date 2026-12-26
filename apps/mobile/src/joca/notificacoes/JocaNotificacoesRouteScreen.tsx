// Joca Studio — NOTIFICACOES: a central de notificações no telemóvel (o sino do Início abre-a). Um toque
// leva ao fio; um aviso do JOCA sem fio, ou que se decide, abre o ecrã dos avisos, que tem os botões.
import { useNavigation } from "@react-navigation/native";
import {
  agruparPorDia,
  avisoSoComDecisao,
  contarPorLer,
  diaLocal,
  paraMarcarComoLidas,
  type EntradaDeNotificacao,
  maquinaDaEntrada,
  maquinaDoAviso,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Alert, Platform, Pressable, ToastAndroid, View } from "react-native";

import { linguaDaSessao } from "../i18n/texto";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { useOpenThread } from "../../features/threads/thread-inspector-navigation";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { marcarVistosNasMaquinas } from "../avisos/rpc";
import { useAssistentes } from "../rotinas/assistentes";
import { useNotificacoes } from "./useNotificacoes";
import { VersaoNovaNoSino } from "../atualizacoes/VersaoNovaNoSino";

function icone(entrada: EntradaDeNotificacao): {
  readonly name: AppSymbolName;
  readonly tint: string;
} {
  switch (entrada.tipo) {
    case "acabou":
      return { name: "checkmark.circle", tint: "accent-success-foreground" };
    case "erro":
      return { name: "exclamationmark.circle", tint: "accent-danger-foreground" };
    case "limite":
      return { name: "exclamationmark.circle", tint: "accent-warning-foreground" };
    case "aprovacao":
    case "precisaDeTi":
      return { name: "exclamationmark.shield", tint: "accent-warning-foreground" };
    case "pergunta":
    case "pedido":
      return { name: "questionmark.bubble", tint: "accent-adaptive-sky-600-400" };
    case "aviso":
      return { name: "bell.badge", tint: "accent-foreground-muted" };
  }
}

export function JocaNotificacoesRouteScreen() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const abrirFio = useOpenThread();
  const { entradas, agora, ambiente, erroDosAvisos, marcarTudoComoLido, fioDoAviso } =
    useNotificacoes();
  const { assistentes } = useAssistentes(ambiente);
  const maquinas = useSavedEnvironmentLabels();
  const [soPorLer, setSoPorLer] = useState(false);
  const porLer = contarPorLer(entradas);
  const marcaveis = paraMarcarComoLidas(entradas);
  const visiveis = soPorLer ? entradas.filter((entrada) => entrada.porLer) : entradas;
  const hoje = diaLocal(new Date(agora).toISOString());
  const ontem = diaLocal(new Date(agora - 86_400_000).toISOString());

  /** The assistant the notice is from; none on a machine from before assistants or once deleted. */
  const quemAvisa = (entrada: EntradaDeNotificacao) =>
    entrada.origem === "chat"
      ? undefined
      : assistentes.find((item) => item.id === entrada.aviso.assistantId)?.name;

  const rotuloDoTipo = (entrada: EntradaDeNotificacao): string => {
    const name = quemAvisa(entrada);
    switch (entrada.tipo) {
      case "acabou":
        return gt`Finished`;
      case "aprovacao":
        return gt`Approval needed`;
      case "pergunta":
        return gt`Input needed`;
      case "pedido":
        return gt`Guest request`;
      case "erro":
        return gt`Thread failed`;
      case "limite":
        return gt`Usage limit reached`;
      case "precisaDeTi":
        return name === undefined ? gt`Needs you` : gt`${{ name }} needs you`;
      case "aviso":
        return name ?? gt`Notice`;
    }
  };

  const rotuloDoDia = (dia: string): string => {
    if (dia === hoje) return gt`Today`;
    if (dia === ontem) return gt`Yesterday`;
    const data = new Date(`${dia}T12:00:00`);
    return Number.isNaN(data.getTime())
      ? dia
      : new Intl.DateTimeFormat(linguaDaSessao(), { dateStyle: "medium" }).format(data);
  };

  const abrir = (entrada: EntradaDeNotificacao) => {
    if (entrada.origem === "chat") {
      abrirFio({ environmentId: entrada.fio.environmentId, threadId: entrada.fio.id });
      return;
    }
    const { aviso } = entrada;
    const threadId =
      aviso.target?.threadId ??
      (aviso.action?.type === "approval" || aviso.action?.type === "question"
        ? aviso.action.threadId
        : undefined);
    const environmentId = aviso.target?.environmentId ?? maquinaDoAviso(aviso) ?? ambiente;
    // Proposals, rules, payments and approvers are decided on their card, not in a thread.
    const decideNoCartao = aviso.status === "open" && avisoSoComDecisao(aviso);
    if (threadId === undefined || environmentId === null || decideNoCartao) {
      navigation.navigate("JocaAvisos");
      return;
    }
    if (aviso.status === "open") void marcarVistosNasMaquinas([aviso], ambiente);
    abrirFio({ environmentId, threadId });
    // Archived chats may not be loaded here: an unknown one gets the same heads-up.
    const fio = fioDoAviso(environmentId, threadId);
    if (aviso.kind === "needsYou" && (fio === undefined || fio.archivedAt !== null)) {
      const texto = `${gt`This chat is archived and something was left unresolved`}
${entrada.titulo}`;
      if (Platform.OS === "android") ToastAndroid.show(texto, ToastAndroid.LONG);
      else Alert.alert(texto);
    }
  };

  return (
    <SettingsScreen title={gt`Notifications`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4 pb-10"
      >
        <View className="flex-row flex-wrap items-center gap-2">
          <Chip label={gt`All`} selected={!soPorLer} onPress={() => setSoPorLer(false)} />
          <Chip
            label={porLer > 0 ? gt`Unread (${{ count: porLer }})` : gt`Unread`}
            selected={soPorLer}
            onPress={() => setSoPorLer(true)}
          />
          <View className="flex-1" />
          <Button
            label={gt`Mark all as read`}
            size="compact"
            tone="text"
            disabled={marcaveis.avisos.length + marcaveis.fios.length === 0}
            onPress={marcarTudoComoLido}
          />
        </View>
        <VersaoNovaNoSino />
        {erroDosAvisos !== null && ambiente !== null ? (
          <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
            {gt`Couldn't read the notices`}
          </Text>
        ) : null}
        {visiveis.length === 0 ? (
          <Text className="py-6 text-center text-sm text-foreground-muted">
            {soPorLer ? gt`Nothing unread.` : gt`No notifications yet.`}
          </Text>
        ) : (
          agruparPorDia(visiveis).map((grupo) => (
            <View key={grupo.dia} className="gap-1">
              <Text className="pt-2 text-xs font-t3-medium text-foreground-muted">
                {rotuloDoDia(grupo.dia)}
              </Text>
              {grupo.entradas.map((entrada) => {
                const simbolo = icone(entrada);
                const daMaquina = maquinaDaEntrada(entrada);
                const maquina =
                  maquinas.size > 1 && daMaquina !== undefined
                    ? maquinas.get(daMaquina)
                    : undefined;
                const quando = [
                  formatRelativeTimeLabel(entrada.quando, messages, agora),
                  ...(maquina === undefined ? [] : [maquina]),
                ].join(" · ");
                return (
                  <Pressable
                    key={entrada.chave}
                    accessibilityRole="button"
                    accessibilityLabel={`${entrada.porLer ? `${gt`Unread`}, ` : ""}${rotuloDoTipo(entrada)}: ${entrada.titulo}, ${quando}`}
                    className="min-h-11 flex-row items-start gap-3 py-2"
                    onPress={() => abrir(entrada)}
                    style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                  >
                    <View className="pt-0.5">
                      <SymbolView
                        name={simbolo.name}
                        size={16}
                        tintColorClassName={simbolo.tint}
                        type="monochrome"
                      />
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text
                        className={
                          entrada.porLer
                            ? "text-sm font-t3-medium text-foreground"
                            : "text-sm text-foreground-muted"
                        }
                        // A question ends the text, so it has to fit.
                        numberOfLines={3}
                      >
                        {entrada.titulo}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {`${rotuloDoTipo(entrada)} · ${quando}`}
                      </Text>
                    </View>
                    {entrada.porLer ? (
                      <View className="mt-1.5 size-2 rounded-full bg-primary" />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))
        )}
        {ambiente === null && !entradas.some((entrada) => entrada.origem === "joca") ? null : (
          <Button
            label={gt`Notices and routines`}
            size="compact"
            tone="secondary"
            onPress={() => navigation.navigate("JocaAvisos")}
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
