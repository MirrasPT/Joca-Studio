// Joca Studio — NOTIFICACOES: o sino com contador no cabeçalho da barra lateral e a lista de tudo o que
// caiu (avisos do JOCA, chats que acabaram, à espera de ti, erros), por dia. Um clique leva ao fio; um aviso
// sem fio, ou que se decide com botões, abre o diálogo dos avisos (sem duplicar o cartão).
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  agruparPorDia,
  avisoSoComDecisao,
  contarPorLer,
  diaLocal,
  paraMarcarComoLidas,
  type EntradaDeNotificacao,
  maquinaDaEntrada,
  maquinaDoAviso,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ArrowUpCircleIcon,
  BellIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { useSidebarMobile } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { cn } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { timestampLocale } from "../../timestampFormat";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { useEnvironmentIdentities } from "../../state/environments";
import { ambienteDoJocaAtom } from "../assistente/casa";
import { abrirDialogoAvisos } from "../assistente/avisos/estado";
import { marcarVistos } from "../assistente/avisos/rpc";
import { useAssistentes } from "../rotinas/assistentes";
import { useNotificacoes } from "./useNotificacoes";

type Filtro = "tudo" | "porLer";

/** A new version of the desktop app is only told here: no system notification. */
function useVersaoNova(): string | null {
  const estado = useDesktopUpdateState();
  switch (estado?.status) {
    case "available":
    case "manual":
    case "downloading":
    case "downloaded":
      return estado.downloadedVersion ?? estado.availableVersion;
    default:
      return null;
  }
}

function Icone({ entrada }: { readonly entrada: EntradaDeNotificacao }) {
  const classe = "size-4 shrink-0";
  switch (entrada.tipo) {
    case "acabou":
      return <CircleCheckIcon aria-hidden className={cn(classe, "text-success-foreground")} />;
    case "erro":
      return <CircleAlertIcon aria-hidden className={cn(classe, "text-destructive-foreground")} />;
    case "limite":
      return <CircleAlertIcon aria-hidden className={cn(classe, "text-warning-foreground")} />;
    case "aprovacao":
    case "precisaDeTi":
      return <ShieldQuestionIcon aria-hidden className={cn(classe, "text-warning-foreground")} />;
    case "pergunta":
    case "pedido":
      return (
        <MessageCircleQuestionIcon aria-hidden className={cn(classe, "text-info-foreground")} />
      );
    case "aviso":
      return <BellIcon aria-hidden className={cn(classe, "text-muted-foreground")} />;
  }
}

export function CentralNotificacoes() {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const ambienteDoJoca = useAtomValue(ambienteDoJocaAtom);
  const { assistentes } = useAssistentes(ambienteDoJoca);
  const { entradas, agora, erroDosAvisos, marcarTudoComoLido, fioDoAviso } = useNotificacoes();
  const maquinas = useEnvironmentIdentities();
  const [aberto, setAberto] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>("tudo");
  const porLer = contarPorLer(entradas);
  const versaoNova = useVersaoNova();
  const marcaveis = paraMarcarComoLidas(entradas);
  const podeMarcar = marcaveis.avisos.length + marcaveis.fios.length > 0;
  const visiveis = filtro === "porLer" ? entradas.filter((entrada) => entrada.porLer) : entradas;
  const hoje = diaLocal(new Date(agora).toISOString());
  const ontem = diaLocal(new Date(agora - 86_400_000).toISOString());

  /** The assistant the notice is from; none on a machine from before assistants or once deleted. */
  const quemAvisa = (entrada: EntradaDeNotificacao) =>
    entrada.origem === "chat"
      ? undefined
      : assistentes.find((item) => item.id === entrada.aviso.assistantId)?.name;

  const rotuloDoTipo = (entrada: EntradaDeNotificacao): string => {
    const name = quemAvisa(entrada);
    switch (entrada.tipo) {
      case "acabou":
        return gt`Finished`;
      case "aprovacao":
        return gt`Approval needed`;
      case "pergunta":
        return gt`Input needed`;
      case "pedido":
        return gt`Guest request`;
      case "erro":
        return gt`Thread failed`;
      case "limite":
        return gt`Usage limit reached`;
      case "precisaDeTi":
        return name === undefined ? gt`Needs you` : gt`${{ name }} needs you`;
      case "aviso":
        return name ?? gt`Notice`;
    }
  };

  /** Said only with more than one computer. */
  const nomeDaMaquina = (entrada: EntradaDeNotificacao) =>
    maquinas.length > 1
      ? maquinas.find((maquina) => maquina.environmentId === maquinaDaEntrada(entrada))?.label
      : undefined;

  const rotuloDoDia = (dia: string): string => {
    if (dia === hoje) return gt`Today`;
    if (dia === ontem) return gt`Yesterday`;
    const data = new Date(`${dia}T12:00:00`);
    return Number.isNaN(data.getTime())
      ? dia
      : new Intl.DateTimeFormat(timestampLocale(), { dateStyle: "medium" }).format(data);
  };

  const irParaFio = (environmentId: EnvironmentId, threadId: ThreadId) => {
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };

  const abrirEntrada = (entrada: EntradaDeNotificacao) => {
    setAberto(false);
    if (entrada.origem === "chat") {
      irParaFio(entrada.fio.environmentId, entrada.fio.id);
      return;
    }
    const { aviso } = entrada;
    const threadId =
      aviso.target?.threadId ??
      (aviso.action?.type === "approval" || aviso.action?.type === "question"
        ? aviso.action.threadId
        : undefined);
    const environmentId = aviso.target?.environmentId ?? maquinaDoAviso(aviso) ?? ambienteDoJoca;
    // Proposals, rules, payments and approvers are decided on their card, not in a thread.
    const decideNoCartao = aviso.status === "open" && avisoSoComDecisao(aviso);
    if (threadId === undefined || environmentId === null || decideNoCartao) {
      abrirDialogoAvisos("avisos");
      return;
    }
    if (aviso.status === "open") void marcarVistos([aviso]);
    irParaFio(environmentId, threadId);
    // Archived chats may not be loaded here: an unknown one gets the same heads-up.
    const fio = fioDoAviso(environmentId, threadId);
    if (aviso.kind === "needsYou" && (fio === undefined || fio.archivedAt !== null)) {
      toastManager.add({
        type: "info",
        title: gt`This chat is archived and something was left unresolved`,
        description: entrada.titulo,
      });
    }
  };

  const rotuloDoSino =
    porLer > 0
      ? gt`Notifications, ${{ count: porLer }} unread`
      : versaoNova === null
        ? gt`Notifications`
        : gt`Notifications, new version available`;

  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger
        render={
          <Button
            aria-label={rotuloDoSino}
            title={rotuloDoSino}
            className="relative [-webkit-app-region:no-drag]"
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <BellIcon className="size-4" />
        {porLer > 0 ? (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 font-semibold text-3xs text-primary-foreground tabular-nums"
          >
            {porLer > 99 ? "99+" : porLer}
          </span>
        ) : versaoNova === null ? null : (
          <span aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-primary" />
        )}
      </PopoverTrigger>
      <PopoverPopup
        aria-label={gt`Notifications`}
        align="start"
        side="bottom"
        width="lg"
        padding="none"
      >
        <div className="flex max-h-[min(36rem,var(--available-height))] flex-col">
          <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
            <h2 className="font-semibold text-sm">{gt`Notifications`}</h2>
            <Button
              size="xs"
              variant="ghost"
              disabled={!podeMarcar}
              onClick={marcarTudoComoLido}
            >{gt`Mark all as read`}</Button>
          </div>
          <div
            role="tablist"
            aria-label={gt`Filter notifications`}
            className="flex gap-1 px-3 pb-2"
          >
            {(
              [
                ["tudo", gt`All`],
                ["porLer", porLer > 0 ? gt`Unread (${{ count: porLer }})` : gt`Unread`],
              ] as const
            ).map(([valor, rotulo]) => (
              <Button
                key={valor}
                role="tab"
                aria-selected={filtro === valor}
                size="xs"
                variant={filtro === valor ? "secondary" : "ghost"}
                onClick={() => setFiltro(valor)}
              >
                {rotulo}
              </Button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
            {erroDosAvisos !== null && ambienteDoJoca !== null ? (
              <p role="alert" className="px-1.5 pb-2 text-destructive-foreground text-xs">
                {gt`Couldn't read the notices`}
              </p>
            ) : null}
            {versaoNova === null ? null : (
              <button
                type="button"
                onClick={() => {
                  setAberto(false);
                  if (isMobile) setOpenMobile(false);
                  void navigate({ to: "/settings/about" });
                }}
                className="flex min-h-11 w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <ArrowUpCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium text-foreground text-sm">{gt`A new version is available`}</span>
                  <span className="truncate text-muted-foreground text-xs">{versaoNova}</span>
                </span>
              </button>
            )}
            {visiveis.length === 0 ? (
              <p className="px-1.5 py-6 text-center text-muted-foreground text-sm">
                {filtro === "porLer" ? gt`Nothing unread.` : gt`No notifications yet.`}
              </p>
            ) : (
              agruparPorDia(visiveis).map((grupo) => (
                <section key={grupo.dia} aria-label={rotuloDoDia(grupo.dia)}>
                  <h3 className="px-1.5 pt-2 pb-1 font-medium text-muted-foreground text-xs">
                    {rotuloDoDia(grupo.dia)}
                  </h3>
                  <ul className="flex flex-col">
                    {grupo.entradas.map((entrada) => {
                      const maquina = nomeDaMaquina(entrada);
                      return (
                        <li key={entrada.chave}>
                          <button
                            type="button"
                            onClick={() => abrirEntrada(entrada)}
                            className="flex min-h-11 w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          >
                            <span className="mt-0.5">
                              <Icone entrada={entrada} />
                            </span>
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span
                                className={cn(
                                  // A question ends the text, so it has to fit.
                                  "line-clamp-3 text-sm wrap-anywhere",
                                  entrada.porLer
                                    ? "font-medium text-foreground"
                                    : "text-muted-foreground",
                                )}
                              >
                                {entrada.titulo}
                              </span>
                              <span className="truncate text-muted-foreground text-xs">
                                {rotuloDoTipo(entrada)}
                                {" · "}
                                {formatRelativeTimeLabel(entrada.quando, messages, agora)}
                                {maquina === undefined ? null : (
                                  <>
                                    {" · "}
                                    <span translate="no">{maquina}</span>
                                  </>
                                )}
                              </span>
                            </span>
                            {entrada.porLer ? (
                              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary">
                                <span className="sr-only">{gt`Unread`}</span>
                              </span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>
          {ambienteDoJoca === null &&
          !entradas.some((entrada) => entrada.origem === "joca") ? null : (
            <div className="border-t px-3 py-2">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setAberto(false);
                  abrirDialogoAvisos("avisos");
                }}
              >{gt`Notices and activity`}</Button>
            </div>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
