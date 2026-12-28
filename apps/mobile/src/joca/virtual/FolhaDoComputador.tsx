// Joca Studio — the assistant's computer, opened from its chat: watch the screen, take the mouse and
// keyboard, give them back, open and close it, and set the computer up.
import { useAtomValue } from "@effect/atom-react";
import { jocaSize } from "@t3tools/client-runtime/state/joca-virtual";
import type { JocaVirtualStatus } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Alert, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { correr, type Resultado } from "../avisos/rpc";
import type { ComputadorDoChat } from "./computadorDoChat";
import { Falta } from "./ComputadorDosAssistentes";
import { PRAZO_DO_ECRA_MS, virtualAtoms, virtualComandos } from "./dados";
import { CorpoDoEcra } from "./EcraAberto";

export function FolhaDoComputador(props: {
  readonly computador: ComputadorDoChat;
  readonly onFechar: () => void;
}) {
  const gt = useGT();
  const { environmentId, screenId, nome, podeOperar } = props.computador;
  const estado = useEnvironmentQuery(virtualAtoms.status({ environmentId, input: {} }));
  const podeMontar = useAtomValue(virtualComandos.computer.permissionAtom(environmentId));
  const [ocupado, setOcupado] = useState(false);
  const status = estado.data;
  const montado = status?.state === "stopped" || status?.state === "running";

  const mandar = async (titulo: string, pedido: () => Promise<Resultado<JocaVirtualStatus>>) => {
    setOcupado(true);
    const resultado = await pedido();
    setOcupado(false);
    estado.refresh();
    if (resultado._tag === "Failure") Alert.alert(titulo, resultado.error);
  };
  const sessao = (action: "open" | "take" | "release" | "close", titulo: string) =>
    void mandar(titulo, () =>
      correr(
        virtualComandos.session,
        environmentId,
        { assistantId: screenId, action },
        PRAZO_DO_ECRA_MS,
      ),
    );

  const corpo = () => {
    if (!status) {
      return (
        <Centro titulo={estado.error ? gt`Couldn't read the computer` : gt`Reading…`}>
          {estado.error ? <Nota>{estado.error}</Nota> : null}
        </Centro>
      );
    }
    if (status.state === "unavailable") return <Falta falta={status.missing} />;
    if (status.state === "installing") {
      const percent = status.progress?.percent ?? null;
      return (
        <Centro titulo={gt`Setting up…`}>
          <Nota>
            {status.progress?.step === "packages"
              ? gt`Adding the browser.`
              : gt`Downloading the base system.`}{" "}
            {gt`You can carry on with the chat.`}
          </Nota>
          {percent === null ? null : (
            <>
              <View
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: percent }}
                className="h-1.5 w-full overflow-hidden rounded-full bg-subtle-strong"
              >
                <View className="h-full bg-primary" style={{ width: `${percent}%` }} />
              </View>
              <Nota>{`${percent}%`}</Nota>
            </>
          )}
        </Centro>
      );
    }
    if (status.state === "absent") {
      return (
        <Centro titulo={gt`The computer isn't set up yet`}>
          <Nota>
            {gt`Each assistant gets a screen with a browser here, apart from your computer.`}{" "}
            {gt`Downloads about ${{ download: jocaSize(status.downloadBytes) }} and takes about ${{ disk: jocaSize(status.installedBytes) }} on disk.`}
          </Nota>
          {status.error ? <Nota>{status.error}</Nota> : null}
          <Button
            label={status.error ? gt`Try again` : gt`Set up`}
            tone="primary"
            fullWidth
            disabled={!podeMontar || ocupado}
            onPress={() =>
              void mandar(gt`Couldn't set up the computer`, () =>
                correr(
                  virtualComandos.computer,
                  environmentId,
                  { action: "setup" },
                  PRAZO_DO_ECRA_MS,
                ),
              )
            }
          />
        </Centro>
      );
    }
    if (!status.screens.includes(screenId)) {
      return (
        <Centro titulo={gt`Screen closed`}>
          <Nota>{gt`The computer turns on by itself when you open the screen of ${{ name: nome }}.`}</Nota>
          <Button
            label={gt`Open screen`}
            tone="primary"
            fullWidth
            disabled={!podeOperar || ocupado}
            loading={ocupado}
            onPress={() => sessao("open", gt`Couldn't open the screen`)}
          />
        </Centro>
      );
    }
    return (
      <CorpoDoEcra
        key={screenId}
        environmentId={environmentId}
        entry={{
          screenId,
          assistant: null,
          open: true,
          inControl: status.inControl.includes(screenId),
        }}
        nome={nome}
        podeOperar={podeOperar}
        ocupado={ocupado}
        onAssumir={() => sessao("take", gt`Couldn't take control`)}
        onDevolver={() => sessao("release", gt`Couldn't give the screen back`)}
        onFecharEcra={() => sessao("close", gt`Couldn't close the screen`)}
      />
    );
  };

  return (
    <Sheet
      title={montado ? gt`Screen of ${{ name: nome }}` : gt`Computer`}
      onClose={props.onFechar}
      fullHeight
    >
      <SheetScrollView contentContainerClassName="grow gap-4 p-4">{corpo()}</SheetScrollView>
    </Sheet>
  );
}

function Centro(props: { readonly titulo: string; readonly children?: ReactNode }) {
  return (
    <View className="flex-1 items-center justify-center gap-2 p-6">
      <SymbolView name="desktopcomputer" size={28} tintColorClassName="accent-icon-muted" />
      <Text textRole="body" className="text-center font-t3-bold text-foreground">
        {props.titulo}
      </Text>
      <View className="w-full items-stretch gap-3">{props.children}</View>
    </View>
  );
}

function Nota(props: { readonly children: ReactNode }) {
  return (
    <Text textRole="footnote" className="text-center text-foreground-muted">
      {props.children}
    </Text>
  );
}
