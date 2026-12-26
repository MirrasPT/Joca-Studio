// Joca Studio — o cofre no telemóvel: a frase de recuperação, a mudança de casa, as cópias e os tipos novos.
// Fala com a máquina do cofre; o que mexe em segredos pede a impressão digital deste telemóvel.
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";
import { vaultContentsChanged } from "@t3tools/client-runtime/state/joca-cofre";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { SeccaoCopias } from "./SeccaoCopias";
import { SeccaoImportar } from "./SeccaoImportar";
import { SeccaoItens } from "./SeccaoItens";
import { SeccaoGemea } from "./SeccaoGemea";
import { SeccaoMudanca } from "./SeccaoMudanca";
import { SeccaoTrocas } from "./SeccaoTrocas";
import { porqueNaoHaItens } from "./logica";
import { FolhaDaFrase } from "./FolhaDaFrase";
import { formatarQuando } from "../avisos/logica";
import { lerEstadoDoCofre } from "./rpc";

/** `parte`: one of the sections alone, for a screen that places them itself. */
export function SeccaoCofre(props: {
  readonly ambiente: EnvironmentId;
  readonly parte?: "importar" | "itens" | "copias";
}) {
  const gt = useGT();
  const { ambiente, parte } = props;
  const [status, setStatus] = useState<JocaVaultStatus | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aCriarFrase, setACriarFrase] = useState(false);

  const ler = async () => {
    const resultado = await lerEstadoDoCofre(ambiente);
    if (resultado._tag === "Success") setStatus(resultado.value);
    setErro(resultado._tag === "Success" ? null : resultado.error);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the vault's state from its machine when the screen opens
  useEffect(() => {
    let atual = true;
    void lerEstadoDoCofre(ambiente).then((resultado) => {
      if (!atual) return;
      if (resultado._tag === "Success") setStatus(resultado.value);
      else setErro(resultado.error);
    });
    return () => {
      atual = false;
    };
  }, [ambiente]);

  if (status === null) {
    return erro === null ? null : (
      <ListSection title={gt`Vault`} problem={erro}>
        <ListActionRow label={gt`Try again`} onPress={() => void ler()} />
      </ListSection>
    );
  }
  // An older server says nothing about recovery: there is nothing here it could answer.
  if (status.recovery === undefined) return null;
  const { recovery } = status;
  // The vault may have moved: what is read from it is read again.
  const mudouDeCasa = (novo: JocaVaultStatus) => {
    setStatus(novo);
    vaultContentsChanged();
  };
  // It works with the vault on another machine too.
  const importar =
    status.state === "open" || status.state === "remote" ? (
      <SeccaoImportar ambiente={ambiente} />
    ) : null;
  if (parte === "importar") {
    return importar === null ? null : <View className="pt-6">{importar}</View>;
  }
  // Nothing here lists the items: say why, never leave a blank.
  const semItens = parte === "copias" ? null : porqueNaoHaItens(status);
  const nome = status.host?.label ?? "";
  const criada = recovery?.state === "ready";
  return (
    <View className="gap-6 pt-6">
      {parte === "copias" ? null : (
        <SeccaoTrocas ambiente={ambiente} status={status} onMudou={setStatus} />
      )}
      {parte === "itens" || status.twin === undefined ? null : (
        <SeccaoGemea ambiente={ambiente} twin={status.twin} onMudou={mudouDeCasa} />
      )}
      {recovery === null || parte === "itens" ? null : (
        <ListSection
          title={gt`Recovery phrase`}
          problem={erro ?? undefined}
          footer={
            criada
              ? gt`Only it opens the backups on another machine.`
              : gt`Not created yet. If the vault computer breaks, only this phrase gets your passwords back.`
          }
        >
          <ListActionRow
            label={criada ? gt`Create a new one` : gt`Create phrase`}
            {...(recovery.confirmedAt === null
              ? {}
              : {
                  description: gt`Created on ${{ date: formatarQuando(recovery.confirmedAt) }}`,
                })}
            onPress={() => setACriarFrase(true)}
          />
        </ListSection>
      )}
      {parte === undefined ? importar : null}
      {parte === "itens" ? null : <SeccaoCopias ambiente={ambiente} onReposta={() => void ler()} />}
      {parte !== "copias" && status.host === null && status.state === "open" ? (
        <SeccaoItens ambiente={ambiente} />
      ) : null}
      {semItens === null ? null : (
        <ListSection
          title={gt`Codes, PINs and personal details`}
          footer={
            {
              noutraMaquina: gt`They are kept on ${{ name: nome }}. See and change them there.`,
              semAcesso: gt`They are kept on ${{ name: nome }}, which can't be reached. Turn it on and try again.`,
              semChave: gt`The computer's vault has no key yet. Open the desktop app on that computer, then try again.`,
              ilegivel: gt`The computer can't read its vault because the key doesn't match. Nothing was overwritten. Restore a backup on that computer.`,
            }[semItens]
          }
        >
          <ListActionRow label={gt`Try again`} onPress={() => void ler()} />
        </ListSection>
      )}
      {parte === "itens" ? null : (
        <SeccaoMudanca ambiente={ambiente} status={status} onMudou={mudouDeCasa} />
      )}
      {aCriarFrase ? (
        <FolhaDaFrase
          ambiente={ambiente}
          substitui={criada}
          onFechar={() => setACriarFrase(false)}
          onCriada={(novo) => {
            setStatus(novo);
            setACriarFrase(false);
          }}
        />
      ) : null}
    </View>
  );
}
