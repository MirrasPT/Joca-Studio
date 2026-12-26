// Joca Studio — depois de se retirar o acesso a uma máquina onde o cofre viveu: o que há a mudar, com nome e site e
// nunca o valor. Tocar numa linha marca-a como mudada, e tocar outra vez volta atrás.
import { vaultChangeKind, vaultChangesByMachine } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { marcarTroca } from "./rpc";

export function SeccaoTrocas(props: {
  readonly ambiente: EnvironmentId;
  readonly status: JocaVaultStatus;
  readonly onMudou: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const marcar = async (id: string, done: boolean) => {
    setOcupada(id);
    setErro(null);
    const resultado = await marcarTroca(props.ambiente, { id, done });
    if (resultado._tag === "Success") props.onMudou(resultado.value);
    else setErro(resultado.error);
    setOcupada(null);
  };
  return vaultChangesByMachine(props.status).map(({ machine, changes, left, byName }) => (
    <ListSection
      key={machine}
      title={gt`Passwords to change: they were on ${{ name: machine }}`}
      problem={erro ?? undefined}
      footer={[
        gt`That machine lost access, but it had these. Change each one on its site and mark it here. Still to change: ${{ count: left }}.`,
        ...(byName
          ? [gt`This device was recognised by its name only. Check that it is the one you removed.`]
          : []),
      ].join(" ")}
    >
      {changes.map(({ done, id, kind, name, site }) => (
        <ListActionRow
          key={id}
          label={
            done
              ? gt`${{ name: name || site }}: changed. Undo`
              : gt`${{ name: name || site }}: I changed this one`
          }
          description={[m(vaultChangeKind(kind)), site].filter(Boolean).join(" · ")}
          loading={ocupada === id}
          disabled={ocupada !== null}
          onPress={() => void marcar(id, !done)}
        />
      ))}
    </ListSection>
  ));
}
