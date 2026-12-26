// As secções desta área nas Definições: fechar a janela, não incomodar e calados. Quem desenha a página
// à volta é a frente Definições; aqui só saem linhas.
import { useAtomValue } from "@effect/atom-react";
import { mutedWithoutOwner } from "@t3tools/client-runtime/state/joca-calados";
import { scratchProjectDefaultLabel } from "@t3tools/client-runtime/state/scratch-project-title";
import type {
  AssistantId,
  EnvironmentId,
  JocaCloseState,
  JocaPersonSettings,
  JocaQuietException,
} from "@t3tools/contracts";
import { fusoDaPessoa } from "@t3tools/shared/jocaSilencio";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Button } from "../../components/ui/button";
import { ensureLocalApi } from "../../localApi";
import { useProjetosDaPessoa } from "../sidebar/foraDosChats";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { ambienteDoJocaAtom } from "../assistente/casa";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { donosAtom } from "./donos";
import { ponteDosAvisos } from "./ponte";

const SILENCIO_POR_OMISSAO = { start: "23:00", end: "08:00" } as const;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function FecharJanela() {
  const gt = useGT();
  const acao = useClientSettings((settings) => settings.jocaCloseAction);
  const [estado, setEstado] = useState<JocaCloseState | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the desktop process once whether it could show the icon
  useEffect(() => {
    let cancelado = false;
    void ponteDosAvisos()
      ?.closeState()
      .then((lido) => {
        if (!cancelado) setEstado(lido);
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, []);

  if (estado === null) return null;
  const rotulos = { background: gt`Keep working`, quit: gt`Close everything` };
  return (
    <SettingsRow
      id="joca-close-action"
      title={gt`Closing the window`}
      description={
        acao === "quit"
          ? gt`Assistants, routines and the voice shortcut stop with it.`
          : estado.icon
            ? gt`Assistants, routines and the voice shortcut keep working. Open the window again from the icon.`
            : gt`This computer can't show the icon, so closing the window may close everything.`
      }
      control={
        <Select
          value={acao}
          onValueChange={(valor) => {
            if (valor === "background" || valor === "quit") {
              void updateClientSettings({ jocaCloseAction: valor });
            }
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-44" aria-label={gt`Closing the window`}>
            <SelectValue>{rotulos[acao]}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value="background">{rotulos.background}</SelectItem>
            <SelectItem value="quit">{rotulos.quit}</SelectItem>
          </SelectPopup>
        </Select>
      }
    />
  );
}

/** Onde vivem os avisos: a máquina dos assistentes ou, sem ela, este computador. */
function useMaquinaDosAvisos(): EnvironmentId | null {
  const casa = useAtomValue(ambienteDoJocaAtom);
  const local = useAtomValue(localEnvironmentIdAtom);
  return casa ?? local;
}

/** O que segue a pessoa: guarda-se já aqui e chega às outras máquinas quando se ligam. */
function useMudarNaPessoa() {
  const gt = useGT();
  return (mudanca: Partial<JocaPersonSettings>) =>
    void personSync.change(mudanca).catch(() => {
      toastManager.add({ type: "error", title: gt`Couldn't save the change` });
    });
}

function NaoIncomodar() {
  const gt = useGT();
  const { jocaQuietHours: silencio, jocaQuietExceptions: passam } = usePersonSettings();
  const mudar = useMudarNaPessoa();
  const mudarHora = (campo: "start" | "end", valor: string) => {
    if (silencio === null || !HORA.test(valor) || silencio[campo] === valor) return;
    mudar({
      jocaQuietHours: { ...silencio, [campo]: valor },
      jocaQuietTimeZone: fusoDaPessoa(),
    });
  };
  const excecoes: ReadonlyArray<readonly [JocaQuietException, string]> = [
    ["alarm", gt`Alarms`],
    ["payment", gt`Payments to confirm`],
    ["needsYou", gt`Other questions and approvals`],
  ];
  return (
    <>
      <SettingsRow
        id="joca-quiet-hours"
        title={gt`Quiet hours`}
        description={gt`Notices wait in the bell until this time is over.`}
        control={
          <div className="flex flex-wrap items-center gap-2">
            {silencio === null ? null : (
              <>
                <Input
                  type="time"
                  size="sm"
                  className="w-28"
                  aria-label={gt`Start of quiet hours`}
                  value={silencio.start}
                  onChange={(event) => mudarHora("start", event.target.value)}
                />
                <span className="text-muted-foreground text-sm">{gt`until`}</span>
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
            <Switch
              aria-label={gt`Quiet hours`}
              checked={silencio !== null}
              onCheckedChange={(ligado) =>
                mudar({
                  jocaQuietHours: ligado ? SILENCIO_POR_OMISSAO : null,
                  jocaQuietTimeZone: ligado ? fusoDaPessoa() : null,
                })
              }
            />
          </div>
        }
      />
      {silencio === null ? null : (
        <SettingsRow id="joca-quiet-exceptions" title={gt`What still gets through`}>
          <div className="flex flex-col gap-2 pt-2">
            {excecoes.map(([chave, nome]) => (
              <label key={chave} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={passam.includes(chave)}
                  onCheckedChange={(ligado) =>
                    mudar({
                      jocaQuietExceptions: ligado
                        ? [...passam.filter((item) => item !== chave), chave]
                        : passam.filter((item) => item !== chave),
                    })
                  }
                />
                {nome}
              </label>
            ))}
          </div>
        </SettingsRow>
      )}
    </>
  );
}

function Calados() {
  const gt = useGT();
  const m = useMessages();
  const pessoa = usePersonSettings();
  const calados = pessoa.jocaMutedProjects;
  const mudar = useMudarNaPessoa();
  const vistos = new Set<string>();
  const projetos = useProjetosDaPessoa().filter(({ id }) => {
    if (vistos.has(id)) return false;
    vistos.add(id);
    return true;
  });
  const semDono = mutedWithoutOwner(pessoa, useAtomValue(donosAtom));
  const remover = async (mudanca: Partial<JocaPersonSettings>) => {
    const pergunta = [
      gt`Remove it from the muted list?`,
      gt`If it still exists on a machine this device does not know, its notices ring again on all your machines.`,
    ].join("\n");
    if (await ensureLocalApi().dialogs.confirm(pergunta)) mudar(mudanca);
  };
  return (
    <SettingsRow
      id="joca-muted-projects"
      title={gt`Muted projects`}
      description={gt`Finished work from muted projects only shows in the bell. Alarms and what waits on you still ring.`}
    >
      {projetos.length === 0 && semDono.length === 0 ? (
        <p className="pt-2 text-muted-foreground text-sm">{gt`No projects yet.`}</p>
      ) : (
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto pt-2">
          {projetos.map((projeto) => (
            <li key={projeto.id}>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={calados.includes(projeto.id)}
                  onCheckedChange={(ligado) =>
                    mudar({
                      jocaMutedProjects: ligado
                        ? [...calados, projeto.id]
                        : calados.filter((id) => id !== projeto.id),
                    })
                  }
                />
                <span data-joca-sem-traducao className="truncate">
                  {scratchProjectDefaultLabel(projeto, m) ?? projeto.title}
                </span>
              </label>
            </li>
          ))}
          {semDono.map(({ id, kind, gone, remove }) => (
            <li key={id} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                {kind === "project"
                  ? gone
                    ? gt`Muted project: not on any machine connected to this device`
                    : gt`Muted project: not on any machine connected now`
                  : gone
                    ? gt`Muted assistant: not on any machine connected to this device`
                    : gt`Muted assistant: not on any machine connected now`}
              </span>
              <Button size="xs" variant="outline" onClick={() => void remover(remove)}>
                {gt`Remove`}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}

/** Para a página de cada assistente, que é da frente Assistentes. */
export function CalarAssistenteRow(props: { readonly assistantId: AssistantId }) {
  const gt = useGT();
  const { jocaMutedAssistants: calados } = usePersonSettings();
  const mudar = useMudarNaPessoa();
  return (
    <SettingsRow
      title={gt`Mute this assistant`}
      description={gt`Its finished work only shows in the bell. Alarms and what waits on you still ring.`}
      control={
        <Switch
          aria-label={gt`Mute this assistant`}
          checked={calados.includes(props.assistantId)}
          onCheckedChange={(ligado) =>
            mudar({
              jocaMutedAssistants: ligado
                ? [...calados, props.assistantId]
                : calados.filter((id) => id !== props.assistantId),
            })
          }
        />
      }
    />
  );
}

function ComMaquina(props: { readonly parte: "silencio" | "calados" }) {
  const environmentId = useMaquinaDosAvisos();
  if (environmentId === null) return null;
  return props.parte === "silencio" ? <NaoIncomodar /> : <Calados />;
}

export const renderSection: JocaSettingsRenderer = (section) =>
  section.id === "background" ? (
    <FecharJanela />
  ) : (
    <ComMaquina parte={section.id === "notices-quiet" ? "silencio" : "calados"} />
  );
