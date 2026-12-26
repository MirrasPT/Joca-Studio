// Joca Studio — ROT-TAREFAS: «Contar ao JOCA» numa tarefa agendada. A sessão corre a tarefa como de
// costume; quando acaba, o JOCA lê o resultado e conta-o ao dono no chat dele (com aviso).
import type { EnvironmentId, ScheduledTaskId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useId, useState } from "react";

import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { correrEm, relatorioAoJocaCommand, rotinasCommand } from "../assistente/avisos/rpc";
import { textoDoEcra } from "~/joca/i18n/texto";

export interface RelatorioAoJoca {
  readonly ligado: boolean;
  readonly mudar: (ligado: boolean) => void;
  /** Saves the choice for the task the editor just saved; only when it changed. */
  readonly gravar: (taskId: ScheduledTaskId) => Promise<void>;
}

export function useRelatorioAoJoca(
  environmentId: EnvironmentId,
  taskId: ScheduledTaskId | null,
): RelatorioAoJoca {
  const gt = useGT();
  const [guardado, setGuardado] = useState(false);
  const [ligado, setLigado] = useState<boolean | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the stored choice from the task's server when the editor opens.
  useEffect(() => {
    if (taskId === null) return;
    let vivo = true;
    void correrEm(environmentId, rotinasCommand, {}).then((resultado) => {
      if (!vivo || resultado._tag !== "Success") return;
      setGuardado(resultado.value.reportToJoca?.includes(taskId) ?? false);
    });
    return () => {
      vivo = false;
    };
  }, [environmentId, taskId]);

  return {
    ligado: ligado ?? guardado,
    mudar: setLigado,
    gravar: async (id) => {
      if (ligado === null || (taskId === id && ligado === guardado)) return;
      if (taskId !== id && !ligado) return;
      const resultado = await correrEm(environmentId, relatorioAoJocaCommand, { id, on: ligado });
      if (resultado._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: gt`Couldn't save «Tell the assistant»`,
          description: textoDoEcra(resultado.error),
        });
      }
    },
  };
}

export function CampoRelatorioAoJoca(props: {
  readonly estado: RelatorioAoJoca;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <label htmlFor={id} className="space-y-0.5">
        <span className="block text-xs font-medium text-foreground">{gt`Tell the assistant`}</span>
        <span className="block text-xs text-muted-foreground">
          {gt`A session runs the task as usual. When it finishes, the assistant reads the result and tells you in its chat.`}
        </span>
      </label>
      <Switch
        id={id}
        checked={props.estado.ligado}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.estado.mudar(Boolean(checked))}
      />
    </div>
  );
}
