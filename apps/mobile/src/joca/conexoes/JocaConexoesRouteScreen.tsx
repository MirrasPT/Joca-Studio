// Joca Studio — CONEXOES: Conexões no telemóvel (`joca/conexoes`), só leitura mais ligar e desligar as
// chaves de API. Juntar chaves, servidores MCP e iniciar sessão em CLIs faz-se no computador.
import type { JocaConnectionsSnapshot } from "@t3tools/contracts";
import {
  SLOW_CONNECTIONS,
  type SlowConnection,
  withConnectionPart,
} from "@t3tools/client-runtime/state/joca-conexoes";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { textoFora } from "../assistente/abrir";
import { useAmbienteDoJocaCasa, useCasaDoJoca } from "../assistente/casa";
import { lerConexoes, mudarConexoes } from "./rpc";

type Leitura =
  | { readonly tipo: "aCarregar" }
  | { readonly tipo: "erro"; readonly erro: string }
  | { readonly tipo: "pronta"; readonly snapshot: JocaConnectionsSnapshot };

export function JocaConexoesRouteScreen() {
  const gt = useGT();
  const messages = useMessages();
  const casa = useCasaDoJoca();
  const ambiente = useAmbienteDoJocaCasa();
  const [pedido, setPedido] = useState(0);
  const chave = `${ambiente ?? ""}:${pedido}`;
  const [lida, setLida] = useState<{ readonly chave: string; readonly leitura: Leitura } | null>(
    null,
  );
  const leitura: Leitura = lida?.chave === chave ? lida.leitura : { tipo: "aCarregar" };
  const [porLer, setPorLer] = useState<ReadonlyArray<SlowConnection>>(SLOW_CONNECTIONS);
  const [falhas, setFalhas] = useState<Partial<Record<SlowConnection, string>>>({});
  const [erroDeMudanca, setErroDeMudanca] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the home machine's connections when the screen opens or the owner retries
  useEffect(() => {
    if (ambiente === null) return;
    let atual = true;
    void (async () => {
      const sabido = await lerConexoes(ambiente, "known");
      if (!atual) return;
      setPorLer(SLOW_CONNECTIONS);
      setFalhas({});
      setLida({
        chave,
        leitura:
          sabido._tag === "Success"
            ? { tipo: "pronta", snapshot: sabido.value }
            : { tipo: "erro", erro: sabido.error },
      });
      if (sabido._tag === "Failure") return;
      // Each service fills in its own part; a slow or missing one leaves the rest alone.
      for (const servico of SLOW_CONNECTIONS) {
        void lerConexoes(ambiente, servico).then((resultado) => {
          if (!atual) return;
          setPorLer((antes) => antes.filter((outro) => outro !== servico));
          if (resultado._tag === "Failure") {
            setFalhas((antes) => ({ ...antes, [servico]: resultado.error }));
            return;
          }
          setLida((antes) =>
            antes?.leitura.tipo === "pronta"
              ? {
                  ...antes,
                  leitura: {
                    tipo: "pronta",
                    snapshot: withConnectionPart(antes.leitura.snapshot, servico, resultado.value),
                  },
                }
              : antes,
          );
        });
      }
    })();
    return () => {
      atual = false;
    };
  }, [ambiente, chave]);

  const estado = {
    connected: gt`Connected`,
    "signed-out": gt`Not signed in`,
    unknown: gt`Unknown`,
  } as const;

  return (
    <SettingsScreen title={gt`Connections`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4 pb-10"
      >
        {ambiente === null ? (
          <Text className="text-sm text-foreground-muted">
            {casa.tipo === "fora"
              ? textoFora(casa.host, messages)
              : gt`The assistant isn't available on this phone's servers yet.`}
          </Text>
        ) : leitura.tipo === "aCarregar" ? (
          <Text className="text-sm text-foreground-muted">{gt`Loading…`}</Text>
        ) : leitura.tipo === "erro" ? (
          <View className="gap-2">
            <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
              {`${gt`Couldn't read the connections`}: ${leitura.erro}`}
            </Text>
            <View className="flex-row">
              <Button
                label={gt`Try again`}
                size="compact"
                onPress={() => setPedido((n) => n + 1)}
              />
            </View>
          </View>
        ) : (
          <>
            <Text className="text-sm font-t3-medium text-foreground">{gt`API keys`}</Text>
            {leitura.snapshot.apiKeys.length === 0 ? (
              <Text className="text-sm text-foreground-muted">{gt`No API keys`}</Text>
            ) : (
              leitura.snapshot.apiKeys.map((k) => (
                <ListToggleRow
                  key={k.id}
                  label={k.label}
                  description={`${k.variable} · ••••${k.last4}`}
                  value={k.enabled}
                  onValueChange={(enabled) =>
                    void mudarConexoes(ambiente, {
                      action: "apiKeySave",
                      id: k.id,
                      label: k.label,
                      variable: k.variable,
                      enabled,
                    }).then((resultado) => {
                      if (resultado._tag === "Failure") return setErroDeMudanca(resultado.error);
                      setErroDeMudanca(null);
                      setLida({ chave, leitura: { tipo: "pronta", snapshot: resultado.value } });
                    })
                  }
                />
              ))
            )}
            {erroDeMudanca === null ? null : (
              <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
                {`${gt`Couldn't change the key`}: ${erroDeMudanca}`}
              </Text>
            )}
            <Text className="pt-2 text-sm font-t3-medium text-foreground">{gt`Google accounts`}</Text>
            {leitura.snapshot.googleAccounts.length === 0 ? (
              <Text className="text-sm text-foreground-muted">{gt`No Google accounts`}</Text>
            ) : (
              leitura.snapshot.googleAccounts.map((c) => (
                <Text key={c.id} className="text-sm text-foreground">
                  {`${c.label}: ${c.status === "unknown" && porLer.includes("google") ? gt`Checking…` : estado[c.status]}${c.user === null ? "" : ` (${c.user})`}`}
                </Text>
              ))
            )}
            {/* JOCA: TAREFAS */}
            {leitura.snapshot.tasks?.domain === undefined ? null : (
              <Text className="pt-2 text-sm text-foreground">
                {`${leitura.snapshot.tasks.name}: ${leitura.snapshot.tasks.domain}`}
              </Text>
            )}
            {leitura.snapshot.tasks === undefined ? null : (
              <ListActionRow
                label={gt`Disconnect the task service «${{ name: leitura.snapshot.tasks.name }}»`}
                tone="danger"
                onPress={() =>
                  void Dialog.confirm({
                    title: gt`Disconnect the task service?`,
                    message: gt`Its address and token are deleted, along with what assistants were allowed to do with it.`,
                    confirmText: gt`Disconnect`,
                    onConfirm: () =>
                      void mudarConexoes(ambiente, { action: "tasksRemove" }).then((resultado) => {
                        if (resultado._tag === "Failure") return setErroDeMudanca(resultado.error);
                        setErroDeMudanca(null);
                        setLida({ chave, leitura: { tipo: "pronta", snapshot: resultado.value } });
                      }),
                  })
                }
              />
            )}
            <Text className="pt-2 text-sm font-t3-medium text-foreground">{gt`Command-line tools`}</Text>
            {falhas.github ? (
              <ListActionRow
                label={`${gt`GitHub: could not confirm this account.`} ${falhas.github} ${gt`Try again`}`}
                onPress={() => setPedido((antes) => antes + 1)}
              />
            ) : null}
            {leitura.snapshot.clis
              .filter((c) => c.id !== "gh" || !falhas.github)
              .map((c) => (
                <Text key={c.id} className="text-sm text-foreground">
                  {`${c.id}: ${c.installed ? gt`Installed` : c.id === "gh" && porLer.includes("github") ? gt`Checking…` : gt`Missing`}${
                    c.accounts.length === 0 ? "" : ` (${c.accounts.map((a) => a.login).join(", ")})`
                  }`}
                </Text>
              ))}
            <Text className="pt-2 text-xs text-foreground-muted">
              {gt`Add keys, MCP servers and accounts on the computer, in Settings → Connections and skills.`}
            </Text>
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
