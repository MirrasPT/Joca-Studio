import { jocaEmptyAssistantsList } from "@t3tools/client-runtime/state/joca-assistentes";
import { T, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../../components/ui/empty";
import { SidebarMenu, SidebarMenuButton } from "../../components/ui/sidebar";
import { Skeleton } from "../../components/ui/skeleton";
import { attachSidebarTree } from "../../lib/sidebarTree";
import { AvisosDasMaquinas, aChegar, TextoDoAviso } from "./AvisoDaMaquina";
import { mostrarJanelaDeCriar, useListaDosAssistentes } from "./dados";
import { JocaPorTrazer } from "./JocaPorTrazer";
import { LinhaDoAssistente } from "./LinhaDoAssistente";
import { TudoParado } from "./TudoParado";

const criar = () => mostrarJanelaDeCriar(true);

/** The Assistants tab: one row per assistant, from every machine. */
export function ListaDeAssistentes() {
  return (
    <>
      <JocaPorTrazer />
      <Conteudo />
    </>
  );
}

function Conteudo() {
  const gt = useGT();
  const { assistentes, maquinas, porDescobrir } = useListaDosAssistentes();
  const variasMaquinas = maquinas.length > 1;

  if (assistentes.length === 0) {
    const semLista = maquinas.filter(({ aviso }) => aviso !== null && !aChegar(aviso));
    const vazia = jocaEmptyAssistantsList({
      loading: porDescobrir || maquinas.some(({ aviso }) => aChegar(aviso)),
      failed: semLista.length > 0,
      machines: maquinas.filter(({ ligada }) => ligada),
    });
    if (vazia === "loading") {
      return (
        <>
          <div role="status" aria-label={gt`Loading assistants`} className="flex flex-col gap-1">
            {[0, 1, 2].map((linha) => (
              <div key={linha} className="flex h-12 items-center gap-2 px-2">
                <Skeleton shape="card" className="size-8" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-3 w-2/3" />
                  <Skeleton className="h-2.5 w-1/3" />
                </div>
              </div>
            ))}
          </div>
          <AvisosDasMaquinas maquinas={maquinas} className="flex flex-col gap-1.5 px-2 py-2" />
        </>
      );
    }
    if (vazia === "disconnected") {
      return (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>
              <T>No machine is connected</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Your assistants show up when a machine is connected.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      );
    }
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            {vazia === "failed" ? (
              <T>Your assistants can't be seen right now</T>
            ) : (
              <T>You have no assistants yet</T>
            )}
          </EmptyTitle>
          {vazia === "failed" ? (
            semLista.map((maquina) => (
              <EmptyDescription key={maquina.environmentId}>
                <TextoDoAviso maquina={maquina} />
              </EmptyDescription>
            ))
          ) : (
            <EmptyDescription>
              <T>
                An assistant has its own chat, folder and memory, and works while you do other
                things.
              </T>
            </EmptyDescription>
          )}
        </EmptyHeader>
        {vazia === "failed" && !maquinas.some(({ pronta }) => pronta) ? null : (
          <EmptyContent>
            <Button size="sm" onClick={criar}>
              <T>Create assistant</T>
            </Button>
          </EmptyContent>
        )}
      </Empty>
    );
  }

  return (
    <>
      <TudoParado assistentes={assistentes} variasMaquinas={variasMaquinas} />
      <SidebarMenu ref={attachSidebarTree} aria-label={gt`Assistants`}>
        {assistentes.map((item) => (
          <LinhaDoAssistente
            key={`${item.environmentId}:${item.assistente.id}`}
            item={item}
            mostrarMaquina={variasMaquinas}
          />
        ))}
        <li>
          <SidebarMenuButton type="button" data-sidebar-row="assistentes:criar" onClick={criar}>
            <PlusIcon />
            <T>Create assistant</T>
          </SidebarMenuButton>
        </li>
      </SidebarMenu>
      <AvisosDasMaquinas maquinas={maquinas} className="flex flex-col gap-1.5 px-2 py-2" />
    </>
  );
}
