// Joca Studio — mudar o cofre para outra máquina ligada. A origem só o larga depois de a outra confirmar que o
// tem; até lá mostra em que ponto está e deixa parar.
import { moveVault, vaultHasContent } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";
import * as Crypto from "expo-crypto";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { useLinkedEnvironments } from "../../state/peerLinks";
import type { Resultado } from "../avisos/rpc";
import { comProva } from "./prova";
import { cancelarMudanca, esperarCofre, lerEstadoDoCofre, mudarCofre } from "./rpc";

export function SeccaoMudanca(props: {
  readonly ambiente: EnvironmentId;
  readonly status: JocaVaultStatus;
  readonly onMudou: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { ambiente, status } = props;
  const ligadas = useLinkedEnvironments(ambiente);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const move = status.move ?? null;
  const { vaultId } = status;

  const correr = async (pedido: Promise<Resultado<JocaVaultStatus>>) => {
    setOcupado(true);
    setErro(null);
    const resultado = await pedido;
    if (resultado._tag === "Success") props.onMudou(resultado.value);
    else {
      setErro(resultado.error);
      const agora = await lerEstadoDoCofre(ambiente);
      if (agora._tag === "Success") props.onMudou(agora.value);
    }
    setOcupado(false);
  };

  if (move !== null) {
    return (
      <ListSection
        title={gt`Moving the vault to ${{ name: move.to.label }}`}
        problem={erro ?? undefined}
        footer={
          move.state === "sending"
            ? gt`Until it arrives, everything stays here.`
            : gt`Waiting for the other machine to confirm. It keeps trying by itself.`
        }
      >
        <ListActionRow
          label={gt`Stop the move`}
          loading={ocupado}
          onPress={() => void correr(cancelarMudanca(ambiente, { moveId: move.id }))}
        />
      </ListSection>
    );
  }
  if (status.host !== null || vaultId === null || ligadas.size === 0 || !vaultHasContent(status)) {
    return null;
  }
  return (
    <ListSection
      title={gt`Move the vault`}
      problem={erro ?? undefined}
      footer={gt`Everything goes: passwords, cards, codes and the recovery phrase. This machine only lets go after the other one confirms.`}
    >
      {[...ligadas].map(([destinationId, nome]) => (
        <ListActionRow
          key={destinationId}
          label={nome}
          disabled={ocupado}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Move the vault to ${{ name: nome }}?`,
              message: gt`Both machines must stay on until it ends.`,
              confirmText: gt`Move`,
              onConfirm: () =>
                void correr(
                  moveVault({
                    from: status,
                    vaultId,
                    random: Crypto.getRandomBytes(32),
                    say: m,
                    expect: (order) => esperarCofre(destinationId, order),
                    move: (moveId) =>
                      comProva(ambiente, "move", destinationId, (proof) =>
                        mudarCofre(ambiente, {
                          destinationId,
                          expectedVaultId: vaultId,
                          moveId,
                          proof,
                        }),
                      ),
                  }),
                ),
            })
          }
        />
      ))}
    </ListSection>
  );
}
