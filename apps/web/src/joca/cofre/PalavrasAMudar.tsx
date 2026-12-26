// Joca Studio — depois de se retirar o acesso a uma máquina onde o cofre viveu: o que há a mudar, com nome e site e nunca o
// valor. Aparece nas Ligações e na página do Cofre, e fica até a pessoa a acabar.
import { useAtomValue } from "@effect/atom-react";
import {
  vaultChangeKind,
  vaultChangesByMachine,
  vaultChangesKey,
} from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, JocaVaultChange, JocaVaultStatus } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { useEnvironmentQueryData } from "~/state/query";

import { avisarSeFalhou, avisosAoVivo } from "../assistente/avisos/rpc";
import { lerEstadoDoCofreEm } from "../assistente/cofre/rpc";
import { marcarTroca, podeMarcarTrocasAtom } from "./rpc";

export function PalavrasAMudar({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const avisos = useEnvironmentQueryData(avisosAoVivo({ environmentId, input: {} }));
  // A new notice of the kind means a new list: it starts over and reads it.
  const chave = `${environmentId} ${vaultChangesKey(avisos?.notices)}`;
  return <Listas key={chave} environmentId={environmentId} />;
}

function Listas({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const podeMarcar = useAtomValue(podeMarcarTrocasAtom(environmentId));
  const [status, setStatus] = useState<JocaVaultStatus | null>(null);
  const [ocupada, setOcupada] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the list from its server when the page opens
  useEffect(() => {
    let atual = true;
    void lerEstadoDoCofreEm(environmentId).then((resultado) => {
      if (atual && resultado._tag === "Success") setStatus(resultado.value);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  const marcar = async ({ done, id }: JocaVaultChange) => {
    setOcupada(id);
    const resultado = await marcarTroca(environmentId, { id, done: !done });
    setOcupada(null);
    if (avisarSeFalhou(gt`Couldn't save the change`, resultado) && resultado._tag === "Success") {
      setStatus(resultado.value);
    }
  };

  return vaultChangesByMachine(status).map(({ machine, changes, left, byName }) => (
    <SettingsSection key={machine} title={gt`Passwords to change`}>
      <SettingsRow
        title={gt`They were on ${{ name: machine }}`}
        description={
          <>
            <span>{gt`That machine lost access, but it had these. Change each one on its site and mark it here. Still to change: ${{ count: left }}.`}</span>
            {byName ? (
              <span className="block">{gt`This device was recognised by its name only. Check that it is the one you removed.`}</span>
            ) : null}
          </>
        }
      />
      {changes.map((troca) => (
        <SettingsRow
          key={troca.id}
          title={
            <span data-joca-sem-traducao className="wrap-anywhere">
              {troca.name || troca.site}
            </span>
          }
          description={
            <span className="wrap-anywhere">
              {m(vaultChangeKind(troca.kind))}
              {troca.site === "" ? null : <span data-joca-sem-traducao> · {troca.site}</span>}
            </span>
          }
          control={
            <Button
              size="sm"
              variant={troca.done ? "ghost" : "outline"}
              disabled={!podeMarcar || ocupada !== null}
              onClick={() => void marcar(troca)}
            >
              {troca.done ? gt`Changed. Undo` : gt`I changed this one`}
            </Button>
          }
        />
      ))}
    </SettingsSection>
  ));
}
