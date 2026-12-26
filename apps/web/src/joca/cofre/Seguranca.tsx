// Joca Studio — a frase de recuperação, as cópias e os tipos novos, na página do Cofre.
import { useAtomValue } from "@effect/atom-react";
import { readVaultContents, vaultContentsChanged } from "@t3tools/client-runtime/state/joca-cofre";
import type { JocaVaultStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { useServerConfigs } from "~/state/entities";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { lerEstadoDoCofre, usePodeMudarCofre } from "../assistente/cofre/rpc";
import { LinhasDasCopias } from "./Copias";
import { LinhaImportar, LinhasPostasDeLado } from "./Importar";
import { LinhasDosItens } from "./Itens";
import { LinhaDaFrase } from "./Recuperacao";
import { LinhaDasVersoes } from "./Versoes";

type Parte = "importar" | "itens" | "copias" | "frase";

/** `parte`: one of the sections alone, for a page that places them itself. */
export function SeccoesDoCofre(props: { readonly parte: Parte }) {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const configs = useServerConfigs();
  if (environmentId === null || !configs.get(environmentId)?.jocaWorkspaceRoot) return null;
  return <Seccoes parte={props.parte} />;
}

function Seccoes({ parte }: { readonly parte: Parte }) {
  const gt = useGT();
  const podeMudar = usePodeMudarCofre();
  const [status, setStatus] = useState<JocaVaultStatus | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // Restoring swaps the vault: the list of items is read again.
  const [volta, setVolta] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the vault's state from the server when the page opens
  useEffect(() => {
    let atual = true;
    // Read again when the vault changes or moves to another machine.
    const parar = readVaultContents(
      () =>
        void lerEstadoDoCofre().then((resultado) => {
          if (!atual) return;
          if (resultado._tag === "Success") setStatus(resultado.value);
          else setErro(resultado.error);
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, []);

  const aqui = status !== null && status.host === null && status.state === "open";
  // Both work with the vault on another machine too.
  const usavel = status !== null && (status.state === "open" || status.state === "remote");
  return (
    <>
      {parte === "importar" && status !== null ? (
        <SettingsSection id="joca-vault-import" title={gt`Import and old versions`}>
          <LinhaImportar pode={podeMudar && usavel} />
          <LinhaDasVersoes podeMudar={podeMudar && usavel} />
          <LinhasPostasDeLado pode={podeMudar && usavel} />
        </SettingsSection>
      ) : null}
      {aqui && parte === "itens" ? (
        <SettingsSection id="joca-vault-items" title={gt`Codes and personal details`}>
          <LinhasDosItens key={volta} podeMudar={podeMudar} />
        </SettingsSection>
      ) : null}
      {parte !== "copias" && parte !== "frase" ? null : (
        <SettingsSection
          id="joca-backups"
          title={parte === "frase" ? gt`Recovery phrase` : gt`Backups and recovery`}
        >
          {status === null ? (
            <SettingsRow title={gt`Recovery phrase`} description={erro ?? gt`Loading…`} />
          ) : (
            <LinhaDaFrase status={status} podeMudar={podeMudar} onMudou={setStatus} />
          )}
          {parte === "copias" ? (
            <LinhasDasCopias
              podeMudar={podeMudar}
              onReposta={() => {
                setVolta((n) => n + 1);
                vaultContentsChanged();
              }}
            />
          ) : null}
        </SettingsSection>
      )}
    </>
  );
}
