// Joca Studio (COFRE-SRV): «Pagamentos» nos avisos do JOCA. Este telemóvel inscreve-se como aparelho que
// aprova pagamentos (o computador autoriza com biometria) e mostra em que ponto está. Só na máquina do
// cofre aberta: é lá que o JOCA paga.
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ativarAprovador, lerAprovadorGuardado } from "./aprovador";
import { type AprovadorLocal, estadoDoAprovador, rotuloDoCofre } from "./logica";
import { lerEstadoDoCofre } from "./rpc";

const lerTudo = (ambiente: EnvironmentId) =>
  Promise.all([lerEstadoDoCofre(ambiente), lerAprovadorGuardado(ambiente)]);

export function SeccaoPagamentos(props: { readonly ambiente: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const [status, setStatus] = useState<JocaVaultStatus | null>(null);
  const [local, setLocal] = useState<AprovadorLocal | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const ambiente = props.ambiente;

  const mostrar = ([resultado, guardado]: Awaited<ReturnType<typeof lerTudo>>) => {
    setLocal(guardado);
    if (resultado._tag === "Success") setStatus(resultado.value);
    else setErro(resultado.error);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the vault's approvers from the server and this phone's saved device id
  useEffect(() => {
    let atual = true;
    void lerTudo(ambiente).then(([resultado, guardado]) => {
      if (!atual) return;
      setLocal(guardado);
      if (resultado._tag === "Success") setStatus(resultado.value);
      else setErro(resultado.error);
    });
    return () => {
      atual = false;
    };
  }, [ambiente]);

  if (status === null) {
    return erro === null ? null : (
      <Text className="pt-4 text-sm text-danger-foreground" accessibilityRole="alert">
        {erro}
      </Text>
    );
  }
  const estado = estadoDoAprovador(status, local);

  const ativar = async () => {
    setOcupado(true);
    setErro(null);
    const resultado = await ativarAprovador(props.ambiente);
    setOcupado(false);
    if (!resultado.ok) {
      setErro(resultado.error);
      return;
    }
    setLocal(resultado.local);
  };

  return (
    <View className="gap-2 pt-4">
      <Text className="text-sm font-t3-medium text-foreground">
        {gt`Devices that approve payments`}
      </Text>
      {estado === "semCofre" ? (
        <Text className="text-sm text-foreground-muted">{rotuloDoCofre(status, messages)}</Text>
      ) : estado === "ativo" ? (
        <Text className="text-sm text-foreground">{gt`This phone approves payments.`}</Text>
      ) : estado === "aEspera" ? (
        <View className="gap-2">
          <Text className="text-sm text-foreground-muted">
            {gt`Waiting for the computer to authorise this phone.`}
          </Text>
          <Button
            label={gt`Try again`}
            size="compact"
            disabled={ocupado}
            onPress={() => void lerTudo(ambiente).then(mostrar)}
          />
        </View>
      ) : (
        <Button
          label={gt`Use this phone to approve payments`}
          size="compact"
          tone="primary"
          disabled={ocupado}
          onPress={() => void ativar()}
        />
      )}
      {erro === null ? null : (
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {erro}
        </Text>
      )}
    </View>
  );
}
