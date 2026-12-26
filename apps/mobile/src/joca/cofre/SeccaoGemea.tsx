// Joca Studio — duas máquinas com o mesmo cofre: diz qual é qual e deixa a pessoa escolher. Nada se escolhe sozinho.
import { newerVaultCopy } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { formatarQuando } from "../avisos/logica";
import { definirMaquinaDoCofre } from "./rpc";

export function SeccaoGemea(props: {
  readonly ambiente: EnvironmentId;
  readonly twin: NonNullable<JocaVaultStatus["twin"]>;
  readonly onMudou: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const { here, machine, there } = props.twin;
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const recente = newerVaultCopy(props.twin);
  const usarAOutra = async () => {
    setOcupado(true);
    setErro(null);
    const resultado = await definirMaquinaDoCofre(props.ambiente, { host: machine.environmentId });
    if (resultado._tag === "Success") props.onMudou(resultado.value);
    else setErro(resultado.error);
    setOcupado(false);
  };
  const linhas = [
    gt`This machine. Entries: ${{ count: here.entries }}. Last change: ${{ date: formatarQuando(here.changedAt) }}`,
    gt`${{ name: machine.label }}. Entries: ${{ count: there.entries }}. Last change: ${{ date: formatarQuando(there.changedAt) }}`,
    ...(recente === null
      ? []
      : [
          recente === "here"
            ? gt`This machine has the most recent change.`
            : gt`${{ name: machine.label }} has the most recent change.`,
        ]),
    gt`What you save on one does not show on the other. To keep this one, open these settings on the other machine and choose this machine there.`,
  ];
  return (
    <ListSection
      title={gt`Two machines have this same vault`}
      problem={erro ?? undefined}
      footer={linhas.join("\n")}
    >
      <ListActionRow
        label={gt`Use the one on ${{ name: machine.label }}`}
        loading={ocupado}
        onPress={() =>
          void Dialog.confirm({
            title: gt`Use the vault on ${{ name: machine.label }}?`,
            message: gt`What was saved only on this machine stops showing. This copy is not deleted: it stays encrypted in the app’s folder here.`,
            confirmText: gt`Use that one`,
            onConfirm: () => void usarAOutra(),
          })
        }
      />
    </ListSection>
  );
}
