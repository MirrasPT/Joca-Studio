// Joca Studio — ROT: o diálogo dos avisos e da atividade do JOCA (janela do JOCA, janela principal e
// Definições). Abre pelo `dialogoAvisosAbertoAtom`. Em ecrã largo mostra as duas colunas lado a lado;
// em ecrã estreito, uma de cada vez. As rotinas vivem agora em Definições → Tarefas agendadas.
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { JocaNotice } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CalendarClockIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../../../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../components/ui/dialog";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { ambienteDoJocaAtom } from "../casa";
import { isJocaAssistantWindow } from "../janela";
import { falhaDaPonte, ponteDoAssistente } from "../ponte";
import { PainelAtividade } from "../atividade/PainelAtividade";
import { type AbaDosAvisos, dialogoAvisosAbertoAtom } from "./estado";
import { PainelAvisos } from "./PainelAvisos";

export function DialogoAvisos() {
  const gt = useGT();
  const navigate = useNavigate();
  const aba = useAtomValue(dialogoAvisosAbertoAtom);
  const fechar = () => appAtomRegistry.set(dialogoAvisosAbertoAtom, null);
  const abas: ReadonlyArray<readonly [AbaDosAvisos, string]> = [
    ["avisos", gt`Notices`],
    ["atividade", gt`Activity`],
  ];

  const abrir = (target: NonNullable<JocaNotice["target"]>) => {
    fechar();
    // A janela do JOCA não navega: pede à principal que abra o JOCA.
    if (isJocaAssistantWindow) {
      void ponteDoAssistente()?.openAssistantInMain().catch(falhaDaPonte("openAssistantInMain"));
      return;
    }
    const environmentId = target.environmentId ?? appAtomRegistry.get(ambienteDoJocaAtom);
    if (environmentId === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, target.threadId)),
    });
  };

  const abrirTarefas = () => {
    fechar();
    void navigate({ to: "/settings/scheduled-tasks" });
  };

  return (
    <Dialog open={aba !== null} onOpenChange={(open) => !open && fechar()}>
      {aba === null ? null : (
        <DialogPopup className="sm:max-w-5xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
              <DialogTitle>{gt`Notices and activity`}</DialogTitle>
              {isJocaAssistantWindow ? null : (
                <Button size="sm" variant="outline" onClick={abrirTarefas}>
                  <CalendarClockIcon aria-hidden />
                  {gt`Routines and scheduled tasks`}
                </Button>
              )}
            </div>
            <div role="tablist" className="flex gap-1 pt-2 lg:hidden">
              {abas.map(([valor, rotulo]) => (
                <Button
                  key={valor}
                  role="tab"
                  aria-selected={aba === valor}
                  variant={aba === valor ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => appAtomRegistry.set(dialogoAvisosAbertoAtom, valor)}
                >
                  {rotulo}
                </Button>
              ))}
            </div>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-6 lg:grid-cols-2">
              <Coluna titulo={gt`Notices`} visivel={aba === "avisos"}>
                <PainelAvisos onAbrir={abrir} />
              </Coluna>
              <Coluna titulo={gt`Activity`} visivel={aba === "atividade"}>
                <PainelAtividade />
              </Coluna>
            </div>
          </DialogPanel>
        </DialogPopup>
      )}
    </Dialog>
  );
}

/** One column: always shown side by side on wide screens; on narrow ones only the chosen tab. */
function Coluna(props: {
  readonly titulo: string;
  readonly visivel: boolean;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={props.titulo}
      className={`min-w-0 flex-col gap-3 lg:flex ${props.visivel ? "flex" : "hidden"}`}
    >
      <h3 className="hidden font-medium text-muted-foreground text-xs uppercase tracking-wide lg:block">
        {props.titulo}
      </h3>
      <div className="min-w-0 lg:max-h-[min(36rem,65vh)] lg:overflow-y-auto lg:pr-1">
        {props.children}
      </div>
    </section>
  );
}
