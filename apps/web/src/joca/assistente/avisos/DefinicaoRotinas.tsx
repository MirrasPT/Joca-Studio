// Joca Studio — ROT: «Avisos e rotinas do JOCA» nas Definições, a seguir à memória: o modelo de
// decisão, o silêncio e o botão que abre o diálogo. Sem `jocaWorkspaceRoot` no ambiente da casa
// diz porquê, como a linha da memória. JOCA-V2: lembra que as rotinas também se gerem no chat.
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { fusoDaPessoa } from "@t3tools/shared/jocaSilencio";

import { SettingsRow } from "../../../components/settings/settingsLayout";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Switch } from "../../../components/ui/switch";
import { toastManager } from "../../../components/ui/toast";
import { personSync, usePersonSettings } from "../../definicoes/pessoa";
import { useServerConfigs } from "../../../state/entities";
import { ambienteDoJocaAtom } from "../casa";
import { abrirDialogoAvisos } from "./estado";
// JOCA: ROT-TAREFAS
import { SeletorDoModelo } from "../../rotinas/VerificacoesDoJoca";
import { SemAssistente } from "../SemAssistente";

const SILENCIO_POR_OMISSAO = { start: "23:00", end: "08:00" } as const;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function JocaRotinasRow() {
  const gt = useGT();
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  const configs = useServerConfigs();
  if (environmentId === null || !configs.get(environmentId)?.jocaWorkspaceRoot) {
    return <SemAssistente title={gt`Notices and activity`} />;
  }
  return (
    <SettingsRow
      title={gt`Notices and activity`}
      control={
        <Button size="sm" variant="outline" onClick={() => abrirDialogoAvisos("avisos")}>
          {gt`Open notices`}
        </Button>
      }
    >
      <Opcoes environmentId={environmentId} />
    </SettingsRow>
  );
}

function Opcoes(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { jocaQuietHours: silencio } = usePersonSettings();
  const mudar = (jocaQuietHours: typeof silencio) =>
    void personSync
      .change({ jocaQuietHours, jocaQuietTimeZone: fusoDaPessoa() })
      .catch(() => toastManager.add({ type: "error", title: gt`Couldn't save the change` }));
  const mudarHora = (campo: "start" | "end", valor: string) => {
    if (silencio === null || !HORA.test(valor) || silencio[campo] === valor) return;
    mudar({ ...silencio, [campo]: valor });
  };

  return (
    <div className="flex flex-col gap-3 pt-2">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-32">{gt`Decision model`}</span>
        {/* JOCA: ROT-TAREFAS — shared with Settings → Scheduled tasks. */}
        <SeletorDoModelo environmentId={props.environmentId} />
      </label>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-32">{gt`Quiet hours`}</span>
        <Switch
          size="sm"
          checked={silencio !== null}
          aria-label={gt`Quiet hours`}
          onCheckedChange={(ligado) => mudar(ligado ? SILENCIO_POR_OMISSAO : null)}
        />
        {silencio === null ? (
          <span className="text-muted-foreground">{gt`No quiet hours`}</span>
        ) : (
          <>
            <span className="text-muted-foreground">{gt`From`}</span>
            <Input
              type="time"
              size="sm"
              className="w-28"
              aria-label={gt`Start of quiet hours`}
              value={silencio.start}
              onChange={(event) => mudarHora("start", event.target.value)}
            />
            <span className="text-muted-foreground">{gt`until`}</span>
            <Input
              type="time"
              size="sm"
              className="w-28"
              aria-label={gt`End of quiet hours`}
              value={silencio.end}
              onChange={(event) => mudarHora("end", event.target.value)}
            />
          </>
        )}
      </div>
      {silencio === null ? null : (
        <p className="text-muted-foreground text-xs">
          {gt`Notices wait in the bell until this time is over.`}
        </p>
      )}
      {/* JOCA-V2: as rotinas também se criam e pausam por conversa. */}
      <p className="text-muted-foreground text-xs">
        {gt`You can also ask the assistant in the chat to create, pause or redirect a routine.`}
      </p>
    </div>
  );
}
