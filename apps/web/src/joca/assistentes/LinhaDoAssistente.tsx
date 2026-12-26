import { T, useGT, useMessages } from "gt-react";
import { EllipsisIcon } from "lucide-react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { useThreadRouteRef } from "../../hooks/useThreadRouteTarget";
import { cn } from "../../lib/utils";
import { useAbrirAssistente, useAbrirPaginaDosAssistentes } from "./abrir";
import {
  COR_DO_ESTADO,
  TEXTO_DE_ANTES,
  TEXTO_DO_ESTADO,
  useEstadoAntesDeDesligar,
  useEstadoDoAssistente,
} from "./estadoAoVivo";
import { ImagemDoAssistente } from "./ImagemDoAssistente";
import type { AssistenteNaLista } from "./lista";
import { useAcabarDeApagar } from "./useAcabarDeApagar";

/** Apart, because the machine's name is the person's own text and is never translated. */
export function EstadoEMaquina(props: {
  readonly item: AssistenteNaLista;
  readonly mostrarMaquina: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { moved } = props.item.assistente;
  const estado = useEstadoDoAssistente(props.item);
  const antes = useEstadoAntesDeDesligar(props.item);
  return (
    <>
      {estado === "mudou" && moved?.kind === "left"
        ? moved.unconfirmed === true
          ? gt`We don't know if it arrived on ${{ machine: moved.machine }}`
          : gt`Moved to ${{ machine: moved.machine }}`
        : m(TEXTO_DO_ESTADO[estado])}
      {antes === null ? null : ` · ${m(TEXTO_DE_ANTES[antes])}`}
      {!props.mostrarMaquina ? null : (
        <>
          {" · "}
          <span dir="auto">{props.item.maquina}</span>
        </>
      )}
    </>
  );
}

export function LinhaDoAssistente(props: {
  readonly item: AssistenteNaLista;
  readonly mostrarMaquina: boolean;
}) {
  const gt = useGT();
  const { assistente, environmentId, ligada } = props.item;
  const estado = useEstadoDoAssistente(props.item);
  const abrir = useAbrirAssistente();
  const abrirPagina = useAbrirPaginaDosAssistentes();
  const acabarDeApagar = useAcabarDeApagar();
  const rota = useThreadRouteRef();
  const aberto =
    rota !== null &&
    rota.environmentId === environmentId &&
    rota.threadId === assistente.mainThreadId;
  const linha = `assistente:${environmentId}:${assistente.id}`;
  const cor = COR_DO_ESTADO[estado];
  const aSair = assistente.state === "deleting";
  const parado = estado === "preparar" || estado === "aApagar";
  const pagina = () => abrirPagina({ environmentId, assistantId: assistente.id });
  const abrirChat = () => {
    if (parado) return;
    // Its chat went to the archive: what is left to do is on its page.
    if (aSair) return pagina();
    void abrir({
      environmentId,
      assistantId: assistente.id,
      name: assistente.name,
      mainThreadId: assistente.mainThreadId,
    });
  };

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        size="lg"
        type="button"
        isActive={aberto}
        aria-current={aberto ? "page" : undefined}
        aria-disabled={parado || undefined}
        data-sidebar-row={linha}
        onClick={abrirChat}
      >
        {/* Not a span: the app's translation leaves a row's own spans alone, taking them for names. */}
        <div className={cn("flex min-w-0 flex-1 items-center gap-2 pe-8", !ligada && "opacity-60")}>
          <ImagemDoAssistente environmentId={environmentId} assistente={assistente} />
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-sidebar-foreground" dir="auto">
              {assistente.name}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs font-normal text-sidebar-muted-foreground">
              {cor === undefined ? null : (
                <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", cor)} />
              )}
              <span className="truncate">
                <EstadoEMaquina item={props.item} mostrarMaquina={props.mostrarMaquina} />
              </span>
            </span>
          </span>
        </div>
      </SidebarMenuButton>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              data-sidebar-action-for={linha}
              aria-label={gt`Options for ${{ name: assistente.name }}`}
              className="absolute inset-e-1.5 top-1/2 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground opacity-0 outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/menu-item:opacity-100 data-popup-open:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
            />
          }
        >
          <EllipsisIcon className="size-4" />
        </MenuTrigger>
        <MenuPopup align="end">
          {aSair ? (
            <MenuItem
              disabled={estado !== "porApagar"}
              onClick={() => void acabarDeApagar(props.item)}
            >
              <T>Try again</T>
            </MenuItem>
          ) : (
            <>
              <MenuItem disabled={parado} onClick={abrirChat}>
                <T>Open chat</T>
              </MenuItem>
              <MenuItem onClick={pagina}>
                <T>Edit</T>
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}
