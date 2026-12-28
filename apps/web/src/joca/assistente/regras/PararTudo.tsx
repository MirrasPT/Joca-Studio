import { useGT } from "gt-react";

import { SettingsRow } from "../../../components/settings/settingsLayout";
import { aChegar } from "../../assistentes/AvisoDaMaquina";
import { useListaDosAssistentes } from "../../assistentes/dados";
import { JocaStopEverything } from "../../permissoes/Suspender";

/** Settings → Stop everything: one button for each machine with assistants. */
export function JocaPararTudoRow() {
  const gt = useGT();
  const { assistentes, maquinas, porDescobrir } = useListaDosAssistentes();
  const title = gt`Assistants, bots and routines`;
  const comAssistentes = maquinas.filter(({ environmentId }) =>
    assistentes.some((assistente) => assistente.environmentId === environmentId),
  );
  if (comAssistentes.length === 0) {
    return (
      <SettingsRow
        title={title}
        description={
          porDescobrir || maquinas.some(({ aviso }) => aChegar(aviso))
            ? gt`Loading…`
            : maquinas.some(({ pronta }) => pronta)
              ? gt`You have no assistants yet`
              : gt`Your assistants show up when a machine is connected.`
        }
      />
    );
  }
  return (
    <SettingsRow title={title}>
      {comAssistentes.map(({ environmentId, label }) => (
        <div key={environmentId} className="pt-3">
          {comAssistentes.length > 1 ? <p className="pb-1 text-sm">{label}</p> : null}
          <JocaStopEverything environmentId={environmentId} />
        </div>
      ))}
    </SettingsRow>
  );
}
