// Joca Studio — U6: o caminho «projeto / chat» do cabeçalho navega sem a barra lateral.
// Projeto → menu dos projetos; chat → menu dos chats do projeto com «Novo chat» no topo.
// As opções do chat atual passam para o botão «…» ao lado do título (`ChatHeader.tsx`).
// O conteúdo dos menus só monta com o menu aberto: fechado, o cabeçalho não lê a lista de chats.

import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, SquarePenIcon } from "lucide-react";
import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import type { MessageResolver } from "../../i18n/messages";
import { WorkspaceBreadcrumbText } from "../../components/WorkspaceBreadcrumb";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { MiddleTruncate } from "../../components/ui/middle-truncate";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { useClientSettings } from "../../hooks/useSettings";
import { useDelegatedUnderParent, useVisibleThreadShells } from "../../state/entities";
import { textDirection } from "../../textDirection";
import { useDosAssistentes } from "../sidebar/foraDosChats";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  chatParaAbrir,
  chatsDoProjeto,
  contarEstados,
  estadoDoChat,
  type EstadoDoChat,
  filtrarPorTexto,
  grupoDoProjeto,
  NAVEGACAO_PESQUISA_MINIMO,
  projetosDoMenu,
} from "./navegacao.logic";
import { textoDoEcra } from "~/joca/i18n/texto";

const SEM_PROJETO = "No project";

/** Nomes de projetos e títulos de chats são do utilizador: o `dir` tira-os da tradução (C10). */
function Nome({ texto }: { readonly texto: string }) {
  return <MenuItemLabel dir={textDirection(texto) ?? "auto"}>{texto}</MenuItemLabel>;
}

// JOCA: U6-ESTADOS — laranja à espera de mim, verde por ler, azul a trabalhar, cinzento parado e lido.
// Sem animação.
const COR_DO_ESTADO: Record<EstadoDoChat, string> = {
  espera: "bg-orange-500 text-white",
  porLer: "bg-emerald-500 text-white",
  trabalhar: "bg-sky-500 text-white",
  parado: "bg-muted-foreground/45 text-background",
};
const ORDEM_DOS_ESTADOS: readonly EstadoDoChat[] = ["espera", "porLer", "trabalhar", "parado"];

function useNomeDoEstado() {
  const gt = useGT();
  return (estado: EstadoDoChat, count: number) =>
    estado === "espera"
      ? gt`${plural(
          { count },
          {
            one: part`${{ count }} thread waiting for you`,
            other: part`${{ count }} threads waiting for you`,
          },
        )}`
      : estado === "porLer"
        ? gt`${plural(
            { count },
            {
              one: part`${{ count }} unread thread`,
              other: part`${{ count }} unread threads`,
            },
          )}`
        : estado === "trabalhar"
          ? gt`${plural(
              { count },
              {
                one: part`${{ count }} thread working`,
                other: part`${{ count }} threads working`,
              },
            )}`
          : gt`${plural(
              { count },
              {
                one: part`${{ count }} idle thread`,
                other: part`${{ count }} idle threads`,
              },
            )}`;
}

function EstadosDoProjeto({ contagem }: { readonly contagem: Record<EstadoDoChat, number> }) {
  const nomeDoEstado = useNomeDoEstado();
  return (
    <span className="ms-auto flex shrink-0 items-center gap-1">
      {ORDEM_DOS_ESTADOS.filter((estado) => contagem[estado] > 0).map((estado) => (
        <span
          key={estado}
          role="img"
          aria-label={nomeDoEstado(estado, contagem[estado])}
          className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-medium text-3xs tabular-nums ${COR_DO_ESTADO[estado]}`}
        >
          {contagem[estado]}
        </span>
      ))}
    </span>
  );
}

function EstadoDoChatPonto({ estado }: { readonly estado: EstadoDoChat }) {
  // Fora do nome acessível do item, que continua a ser só o título.
  return (
    <span aria-hidden className={`ms-auto size-2 shrink-0 rounded-full ${COR_DO_ESTADO[estado]}`} />
  );
}

function primeiroComEnter(event: KeyboardEvent<HTMLInputElement>, escolher: () => void) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  event.preventDefault();
  escolher();
}

function avisarFalha(title: string, error: unknown, m: MessageResolver) {
  toastManager.add({
    type: "error",
    title,
    description: error instanceof Error ? textoDoEcra(error.message) : m(msg`An error occurred.`),
  });
}

function useAbrirChat() {
  const navigate = useNavigate();
  return (ref: ScopedThreadRef) => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
}

export function JocaProjectSwitcher({
  project,
  label,
}: {
  readonly project: EnvironmentProject;
  readonly label: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt`Switch project: ${{ label }}`}
                  className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
            />
          }
        >
          <ProjectFavicon project={project} className="size-3.5" />
          <MiddleTruncate
            data-slot="workspace-breadcrumb-text"
            value={label}
            showTitle={false}
            variant="cap-aligned"
          />
        </TooltipTrigger>
        <TooltipPopup side="top">
          <T>Switch project</T>
        </TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" className="w-80">
        <ProjetosDoMenu project={project} onDone={() => setOpen(false)} />
      </MenuPopup>
    </Menu>
  );
}

function ProjetosDoMenu({
  project,
  onDone,
}: {
  readonly project: EnvironmentProject;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const grupos = projetosDoMenu(useSidebarProjectGroups());
  const chats = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const { botsSemPai } = useDosAssistentes();
  const ordem = useClientSettings((settings) => settings.sidebarThreadSortOrder);
  const handleNewThread = useNewThreadHandler();
  const abrirChat = useAbrirChat();
  const [pesquisa, setPesquisa] = useState("");
  const nome = (grupo: (typeof grupos)[number]) =>
    grupo.isScratch === true ? SEM_PROJETO : grupo.displayName;
  const visiveis = filtrarPorTexto(grupos, pesquisa, nome);
  const atual = grupoDoProjeto(grupos, project);

  const escolher = (projectKey: string) => {
    const grupo = grupos.find((candidato) => candidato.projectKey === projectKey);
    if (!grupo) return;
    onDone();
    // Como a paleta ao escolher um projeto: o chat mais recente por concluir, ou um novo.
    const chat = chatParaAbrir(chats, grupo, delegatedUnderParent, ordem, new Date().toISOString());
    if (chat) {
      abrirChat(scopeThreadRef(chat.environmentId, chat.id));
      return;
    }
    // JOCA: MULTI-PC
    handleNewThread(scopeProjectRef(grupo.environmentId, grupo.id), { pickMachine: true }).catch(
      (error: unknown) => avisarFalha(m(msg("Could not start thread")), error, m),
    );
  };

  return (
    <>
      {grupos.length >= NAVEGACAO_PESQUISA_MINIMO ? (
        <MenuSearchInput
          autoFocus
          value={pesquisa}
          onChange={(event) => setPesquisa(event.currentTarget.value)}
          onKeyDown={(event) =>
            primeiroComEnter(event, () => {
              const primeiro = visiveis[0];
              if (primeiro) escolher(primeiro.projectKey);
            })
          }
          placeholder={gt`Search projects`}
          aria-label={gt`Search projects`}
        />
      ) : null}
      <MenuGroup>
        <MenuGroupLabel>
          <T>Projects</T>
        </MenuGroupLabel>
        <MenuRadioGroup value={atual?.projectKey ?? ""} onValueChange={escolher}>
          {visiveis.map((grupo) => (
            <MenuRadioItem key={grupo.projectKey} value={grupo.projectKey} closeOnClick>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <ProjectFavicon project={grupo} className="size-3.5 shrink-0" />
                <Nome texto={nome(grupo)} />
                {/* JOCA: U6-ESTADOS */}
                <EstadosDoProjeto
                  contagem={contarEstados(
                    chatsDoProjeto(chats, grupo, delegatedUnderParent, ordem, botsSemPai).abertos,
                  )}
                />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {visiveis.length === 0 ? (
          <MenuItem disabled>
            <T>No projects found</T>
          </MenuItem>
        ) : null}
      </MenuGroup>
    </>
  );
}

export function JocaThreadSwitcher({
  project,
  threadRef,
  title,
  onNewThread,
  onTitleDoubleClick,
}: {
  readonly project: EnvironmentProject | null;
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  // The T3 leaves it out when the user cannot start a thread in this project.
  readonly onNewThread?: (() => void) | undefined;
  readonly onTitleDoubleClick?: ((event: MouseEvent) => void) | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt`Switch thread: ${{ title }}`}
                  onDoubleClick={
                    onTitleDoubleClick === undefined
                      ? undefined
                      : (event) => {
                          setOpen(false);
                          onTitleDoubleClick(event);
                        }
                  }
                  className="group/thread-title inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
            />
          }
        >
          <h2 className="min-w-0" dir={textDirection(title)}>
            <WorkspaceBreadcrumbText>{title}</WorkspaceBreadcrumbText>
          </h2>
          <ChevronDownIcon
            aria-hidden
            data-thread-title-chevron
            className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
          />
        </TooltipTrigger>
        <TooltipPopup side="top">
          <span data-joca-sem-traducao>{title}</span>
        </TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" className="w-80">
        <ChatsDoMenu
          project={project}
          threadRef={threadRef}
          onNewThread={
            onNewThread &&
            (() => {
              setOpen(false);
              onNewThread();
            })
          }
          onDone={() => setOpen(false)}
        />
      </MenuPopup>
    </Menu>
  );
}

function ChatsDoMenu({
  project,
  threadRef,
  onNewThread,
  onDone,
}: {
  readonly project: EnvironmentProject | null;
  readonly threadRef: ScopedThreadRef;
  readonly onNewThread: (() => void) | undefined;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const grupos = useSidebarProjectGroups();
  const chats = useVisibleThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const { botsSemPai } = useDosAssistentes();
  const ordem = useClientSettings((settings) => settings.sidebarThreadSortOrder);
  const abrirChat = useAbrirChat();
  const [pesquisa, setPesquisa] = useState("");
  const grupo = project === null ? null : grupoDoProjeto(grupos, project);
  const { abertos, concluidos } =
    grupo === null
      ? { abertos: [], concluidos: [] }
      : chatsDoProjeto(chats, grupo, delegatedUnderParent, ordem, botsSemPai);
  const titulo = (chat: (typeof abertos)[number]) => chat.title;
  const abertosVisiveis = filtrarPorTexto(abertos, pesquisa, titulo);
  const concluidosVisiveis = filtrarPorTexto(concluidos, pesquisa, titulo);
  const chave = (chat: (typeof abertos)[number]) =>
    scopedThreadKey(scopeThreadRef(chat.environmentId, chat.id));

  const escolher = (key: string) => {
    const chat = [...abertos, ...concluidos].find((candidato) => chave(candidato) === key);
    if (!chat) return;
    onDone();
    abrirChat(scopeThreadRef(chat.environmentId, chat.id));
  };
  const lista = (itens: ReadonlyArray<(typeof abertos)[number]>): ReactNode =>
    itens.map((chat) => (
      <MenuRadioItem key={chave(chat)} value={chave(chat)} closeOnClick>
        {/* JOCA: U6-ESTADOS */}
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <Nome texto={chat.title} />
          <EstadoDoChatPonto estado={estadoDoChat(chat)} />
        </span>
      </MenuRadioItem>
    ));

  return (
    <>
      {abertos.length + concluidos.length >= NAVEGACAO_PESQUISA_MINIMO ? (
        <MenuSearchInput
          autoFocus
          value={pesquisa}
          onChange={(event) => setPesquisa(event.currentTarget.value)}
          onKeyDown={(event) =>
            primeiroComEnter(event, () => {
              const primeiro = abertosVisiveis[0] ?? concluidosVisiveis[0];
              if (primeiro) escolher(chave(primeiro));
            })
          }
          placeholder={gt`Search threads`}
          aria-label={gt`Search threads`}
        />
      ) : null}
      {onNewThread ? (
        <>
          <MenuItem onClick={onNewThread}>
            <SquarePenIcon aria-hidden />
            <T>New thread</T>
          </MenuItem>
          <MenuSeparator />
        </>
      ) : null}
      <MenuRadioGroup value={scopedThreadKey(threadRef)} onValueChange={escolher}>
        {lista(abertosVisiveis)}
      </MenuRadioGroup>
      {concluidosVisiveis.length > 0 ? (
        <MenuGroup>
          <MenuGroupLabel>
            <T>Settled</T>
          </MenuGroupLabel>
          <MenuRadioGroup value={scopedThreadKey(threadRef)} onValueChange={escolher}>
            {lista(concluidosVisiveis)}
          </MenuRadioGroup>
        </MenuGroup>
      ) : null}
      {abertosVisiveis.length + concluidosVisiveis.length === 0 ? (
        <MenuItem disabled>
          <T>No threads found</T>
        </MenuItem>
      ) : null}
    </>
  );
}
