import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import type { JocaListedAssistant } from "@t3tools/client-runtime/state/joca-assistentes";
import { JOCA_PROACTIVITY_DEFAULT } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { serverEnvironment } from "../../state/server";
import { PainelEscritorio } from "../escritorio/PainelEscritorio";
import { GastoDoAssistente } from "../gasto/GastoDoAssistente";
import { MemoriaDoAssistente } from "../memoria/SeccaoMemoria";
import { JocaAssistantAccounts } from "../permissoes/Contas";
import { JocaDoneAlone } from "../permissoes/FezSozinho";
import { JocaPermissionList } from "../permissoes/ListaDePermissoes";
import { SeccaoDasRotinas } from "../rotinas/SeccaoDasRotinas";
import { OpcoesDeProatividade } from "../proatividade/OpcoesDeProatividade";
import { NaoEstaCa } from "./NaoEstaCa";
import { NaoFicouGravado } from "./NaoFicouGravado";
import { type Parte, TITULO_DA_PARTE } from "./partes";
import { SkillsDoAssistente } from "./SkillsDoAssistente";
import { useAssistente, useGravar, useMotivo } from "./useAssistente";

/** One part of an assistant's page, on a screen of its own so the page stays short. */
export function ParteDoAssistenteRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: string;
  readonly assistantId: string;
  readonly part: Parte;
}>) {
  const m = useMessages();
  const { part } = route.params;
  const { item, loading } = useAssistente(route.params);
  return (
    <SettingsScreen title={m(TITULO_DA_PARTE[part])}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4 pb-10"
      >
        {item === null ? <NaoEstaCa loading={loading} /> : <Conteudo item={item} part={part} />}
      </ScrollView>
    </SettingsScreen>
  );
}

function Conteudo(props: { readonly item: JocaListedAssistant; readonly part: Parte }) {
  const gt = useGT();
  const { item, part } = props;
  const motivo = useMotivo(item);
  const alvo = { environmentId: item.environmentId, assistantId: item.assistant.id };
  const desligada = !item.connected;
  const conteudo = () => {
    switch (part) {
      case "instructions":
        return <PainelEscritorio {...alvo} desligada={desligada} />;
      case "memory":
        return <MemoriaDoAssistente {...alvo} desligada={desligada} />;
      case "skills":
        return <SkillsDoAssistente {...alvo} bloqueado={motivo !== null} desligada={desligada} />;
      case "routines":
        return <Rotinas item={item} />;
      case "proactivity":
        return <Proatividade item={item} bloqueado={motivo !== null} />;
      case "permissions":
        return <JocaPermissionList {...alvo} />;
      case "accounts":
        return <JocaAssistantAccounts {...alvo} />;
      case "spend":
        return <GastoDoAssistente {...alvo} />;
      case "done-alone":
        return <JocaDoneAlone {...alvo} />;
    }
  };
  // These are read from the machine as they are: with it off, there is nothing to show.
  const soLigada =
    part === "permissions" || part === "accounts" || part === "spend" || part === "done-alone";
  return (
    <>
      <Text className="text-sm text-foreground-muted">{item.assistant.name}</Text>
      {motivo === null ? null : (
        <Text className="text-sm text-foreground-muted" accessibilityLiveRegion="polite">
          {motivo}
        </Text>
      )}
      {desligada && soLigada ? (
        <Text className="text-sm text-foreground-muted">
          {gt`It shows up here when the machine is on.`}
        </Text>
      ) : (
        conteudo()
      )}
    </>
  );
}

function Rotinas({ item }: { readonly item: JocaListedAssistant }) {
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(item.environmentId));
  return (
    <SeccaoDasRotinas
      environment={{ environmentId: item.environmentId, label: item.machine, serverConfig }}
      assistantId={item.assistant.id}
      desligada={!item.connected}
    />
  );
}

function Proatividade(props: { readonly item: JocaListedAssistant; readonly bloqueado: boolean }) {
  const gt = useGT();
  const { item } = props;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(item.environmentId));
  const { escolhido, aGravar, falha, gravar, repetir, desistir } = useGravar(item);
  const parado = props.bloqueado || aGravar;
  return (
    <View className="gap-6">
      {escolhido.proactivity === null ? (
        <Text className="text-sm text-foreground-muted">{gt`Same as the others`}</Text>
      ) : (
        <Button
          label={gt`Same as the others`}
          disabled={parado}
          onPress={() => void gravar({ proactivity: null })}
        />
      )}
      <NaoFicouGravado falha={falha} ocupado={parado} onRepetir={repetir} onDesistir={desistir} />
      <OpcoesDeProatividade
        value={escolhido.proactivity ?? settings?.jocaProactivity ?? JOCA_PROACTIVITY_DEFAULT}
        disabled={parado}
        onChange={(proactivity) => void gravar({ proactivity })}
      />
    </View>
  );
}
