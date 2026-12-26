// Joca Studio — Definições → Regras: «Parar tudo» e o que o motor de permissões faz com qualquer
// assistente. Não há aqui nada para escolher: o que cada um pode fazer sem perguntar está na página dele.
import { useGT } from "gt-react";

import { SettingsRow } from "../../../components/settings/settingsLayout";
import { aChegar } from "../../assistentes/AvisoDaMaquina";
import { useListaDosAssistentes } from "../../assistentes/dados";
import { JocaStopEverything } from "../../permissoes/Suspender";

export function JocaRegrasRow() {
  const gt = useGT();
  const { assistentes, maquinas, porDescobrir } = useListaDosAssistentes();
  const title = gt`What needs your permission`;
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
    <SettingsRow
      title={title}
      description={gt`What assistants, bots and routines do on their own when they work with Claude.`}
    >
      <Regras />
      {comAssistentes.map(({ environmentId, label }) => (
        <div key={environmentId} className="pt-3">
          {comAssistentes.length > 1 ? <p className="pb-1 text-sm">{label}</p> : null}
          <JocaStopEverything environmentId={environmentId} />
        </div>
      ))}
    </SettingsRow>
  );
}

export function Regras() {
  const gt = useGT();
  return (
    <>
      <ul className="flex list-disc flex-col gap-1 ps-4 pt-2 text-muted-foreground text-sm">
        <li>{gt`Commands the app understands in full, and that only read or create, run on their own.`}</li>
        <li>
          {gt`Writing over a file, deleting, sending, publishing and anything the app can't understand ask you in the chat first.`}
        </li>
        <li>{gt`What an assistant is already allowed, including what you answered «From now on», no longer asks. See it and take it away in each assistant's page.`}</li>
        <li>{gt`Paying and buying always ask.`}</li>
        <li>{gt`The app's own data, saved passwords and other assistants' memories are refused.`}</li>
      </ul>
      <p className="pt-2 text-sm text-warning-foreground">
        {gt`With Codex or Antigravity, an assistant can read any file on this computer, including saved keys and passwords, without asking you.`}{" "}
        {gt`The same goes for every other model that isn't Claude.`}
      </p>
    </>
  );
}
