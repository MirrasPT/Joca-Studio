// Joca Studio — Arquivo: barra de pesquisa, separadores «Projetos» e «Chats» e grupos colapsáveis.
// Desarquivar um projeto devolve apenas o projeto (os chats arquivados mantêm-se no arquivo);
// clicar num projeto na tab «Projetos» abre-o já descolapsado na tab «Chats».

import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  joinProjectsAcrossMachines,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArchiveX,
  ChevronDownIcon,
  FolderIcon,
  MessageSquareIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { AppRouteModal, AppRouteModalClose } from "../../components/AppRouteModal";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { RelativeTime } from "../../components/RelativeTime";
import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { ScrollArea } from "../../components/ui/scroll-area";
import { Spinner } from "../../components/ui/spinner";
import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { WorkspacePageContainer } from "../../components/WorkspacePageContainer";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { cn } from "../../lib/utils";
import { useProjects, useServerConfigs } from "../../state/entities";
import { desarquivarTodos, useDesarquivarBot } from "../bots/DesarquivarBot";
import { filtrarChatsArquivados, filtrarProjetosArquivados, organizarArquivo } from "./logica";
import { useArquivoProjeto } from "./useArquivoProjeto";
import { textoDoEcra } from "~/joca/i18n/texto";

type AbaDoArquivo = "projetos" | "chats";

function BotaoIcone(props: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly destructive?: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant={props.destructive ? "destructive-outline" : "outline"}
            size="icon-sm"
            aria-label={props.label}
            disabled={props.disabled}
            onClick={props.onClick}
          />
        }
      >
        {props.icon}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

export function ArquivoPage() {
  const gt = useGT();
  const serverConfigs = useServerConfigs();
  const environmentIds: EnvironmentId[] = [...serverConfigs.keys()];
  const projects = useProjects();
  const { snapshots, error, isLoading, refresh } = useArchivedThreadSnapshots(environmentIds);
  const { unarchiveThread, confirmAndDeleteThread } = useThreadActions();
  const { desarquivarProjeto } = useArquivoProjeto();
  const pendentesRef = useRef(new Set<string>());
  const [pendentes, setPendentes] = useState<ReadonlySet<string>>(() => new Set());
  const [pesquisa, setPesquisa] = useState("");
  const [abaEscolhida, setAbaEscolhida] = useState<AbaDoArquivo | null>(null);
  const [abertos, setAbertos] = useState<ReadonlySet<string>>(() => new Set());
  const [soltosAberto, setSoltosAberto] = useState<boolean | null>(null);
  const [chaveFocada, setChaveFocada] = useState<string | null>(null);
  const secoesRef = useRef(new Map<string, HTMLElement>());

  const chats = snapshots.flatMap(({ environmentId, snapshot }) =>
    snapshot.threads.map((thread) => presentThreadShell(environmentId, thread)),
  );
  const { escolher, dialogo } = useDesarquivarBot(chats);
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const arquivo = organizarArquivo(
    projects,
    chats,
    joinProjectsAcrossMachines(projects, projectGroupingSettings),
  );
  type Chat = (typeof chats)[number];
  type Projeto = (typeof projects)[number];

  const aPesquisar = pesquisa.trim().length > 0;
  const projetosArquivados = filtrarProjetosArquivados(arquivo.projetos, pesquisa);
  const chatsFiltrados = filtrarChatsArquivados(arquivo, pesquisa, chaveFocada);
  const totalProjetosArquivados = arquivo.projetos.filter((grupo) => grupo.arquivado).length;
  const totalChatsArquivados =
    arquivo.soltos.length + arquivo.projetos.reduce((acc, grupo) => acc + grupo.chats.length, 0);
  const aba: AbaDoArquivo =
    abaEscolhida ??
    (totalProjetosArquivados > 0 || totalChatsArquivados === 0 ? "projetos" : "chats");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the DOM section of the project clicked in the Projects tab into view
  useEffect(() => {
    if (aba !== "chats" || chaveFocada === null) return;
    const el = secoesRef.current.get(chaveFocada);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [aba, chaveFocada]);

  const reportarFalha = (result: AtomCommandResult<unknown, unknown> | null, title: string) => {
    if (result?._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          failure instanceof Error ? textoDoEcra(failure.message) : gt`An error occurred.`,
      }),
    );
  };

  const comPendente = async (chave: string, acao: () => Promise<void>) => {
    // A second click while the first is still running would send the command twice.
    const set = pendentesRef.current;
    if (set.has(chave)) return;
    set.add(chave);
    setPendentes(new Set(set));
    try {
      await acao();
    } catch (cause) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Archive action failed`,
          description:
            cause instanceof Error ? textoDoEcra(cause.message) : textoDoEcra(String(cause)),
        }),
      );
    }
    set.delete(chave);
    setPendentes(new Set(set));
  };

  // The server starts no run in an archived chat, so a chat opens out of the archive, not inside it.
  const abrirChat = (chat: Chat) =>
    void comPendente(scopedThreadKey(scopeThreadRef(chat.environmentId, chat.id)), async () => {
      const alvos = await escolher(chat);
      const result = await desarquivarTodos(alvos, (alvo) =>
        unarchiveThread(alvo, { navigate: alvo === alvos.at(-1) }),
      );
      if (result === undefined) return refresh();
      if (result._tag === "Success") refresh();
      reportarFalha(result, gt`Failed to unarchive chat`);
    });

  const desarquivarChat = (chat: Chat) =>
    void comPendente(scopedThreadKey(scopeThreadRef(chat.environmentId, chat.id)), async () => {
      const result = await desarquivarTodos(await escolher(chat), unarchiveThread);
      if (result === undefined) return refresh();
      if (result._tag === "Success") refresh();
      reportarFalha(result, gt`Failed to unarchive chat`);
    });

  const apagarChat = (chat: Chat) =>
    void comPendente(scopedThreadKey(scopeThreadRef(chat.environmentId, chat.id)), async () => {
      const result = await confirmAndDeleteThread(
        scopeThreadRef(chat.environmentId, chat.id),
        chat.title,
      );
      if (result._tag === "Success") refresh();
      reportarFalha(result, gt`Failed to delete chat`);
    });

  // Desarquiva apenas o projeto; os chats arquivados mantêm-se sempre no arquivo.
  const desarquivarSoProjeto = (chave: string, membros: readonly Projeto[]) =>
    void comPendente(chave, async () => {
      const arquivados = membros.filter((membro) => membro.archivedAt != null);
      const ok = await desarquivarProjeto(
        arquivados.map((membro) => ({ ...membro, environmentLabel: null })),
      );
      if (ok) refresh();
    });

  const alternarGrupo = (chave: string) => {
    setAbertos((atual) => {
      const seguinte = new Set(atual);
      if (!seguinte.delete(chave)) seguinte.add(chave);
      return seguinte;
    });
  };

  const abrirProjetoNosChats = (chave: string) => {
    setPesquisa("");
    setChaveFocada(chave);
    setAbertos((atual) => new Set(atual).add(chave));
    setAbaEscolhida("chats");
  };

  const rotuloContagemChats = (count: number) =>
    count === 0
      ? gt`No archived chats`
      : gt`${plural(
          { count },
          {
            one: part`${{ count }} archived chat`,
            other: part`${{ count }} archived chats`,
          },
        )}`;

  const linhaDeChat = (chat: Chat) => {
    const chave = scopedThreadKey(scopeThreadRef(chat.environmentId, chat.id));
    return (
      <SettingsRow
        key={chave}
        title={
          <button
            type="button"
            className="min-w-0 cursor-pointer truncate text-left hover:underline"
            dir="auto"
            disabled={pendentes.has(chave)}
            onClick={() => abrirChat(chat)}
          >
            {chat.title}
          </button>
        }
        description={
          <span>
            <T>Moved to archive</T> <RelativeTime timestamp={chat.archivedAt ?? chat.createdAt} />
          </span>
        }
        control={
          <div className="flex shrink-0 items-center gap-2">
            <BotaoIcone
              label={gt`Unarchive and open`}
              icon={<MessageSquareIcon className="size-3.5" />}
              disabled={pendentes.has(chave)}
              onClick={() => abrirChat(chat)}
            />
            <BotaoIcone
              label={gt`Unarchive`}
              icon={<ArchiveX className="size-3.5" />}
              disabled={pendentes.has(chave)}
              onClick={() => desarquivarChat(chat)}
            />
            <BotaoIcone
              label={gt`Delete`}
              destructive
              icon={<Trash2Icon className="size-3.5" />}
              disabled={pendentes.has(chave)}
              onClick={() => apagarChat(chat)}
            />
          </div>
        }
      />
    );
  };

  const tudoVazio = arquivo.soltos.length === 0 && arquivo.projetos.length === 0;
  const mostrarSoltosAberto =
    aPesquisar ||
    (soltosAberto ?? (chatsFiltrados.projetos.length === 0 || chatsFiltrados.soltos.length <= 5));

  return (
    <AppRouteModal label={gt`Archived items`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <ArchiveIcon className="size-4 text-muted-foreground" />
          <h1 className="flex-1 text-sm font-medium">
            <T>Archived items</T>
          </h1>
          <AppRouteModalClose />
        </header>

        {!tudoVazio ? (
          <div className="shrink-0 border-b bg-background/95">
            <WorkspacePageContainer className="gap-3 py-3">
              <div className="relative flex items-center">
                <SearchIcon
                  aria-hidden
                  className="pointer-events-none absolute start-3 size-4 text-muted-foreground"
                />
                <input
                  type="search"
                  value={pesquisa}
                  onChange={(event) => {
                    setPesquisa(event.currentTarget.value);
                    if (chaveFocada !== null) setChaveFocada(null);
                  }}
                  placeholder={gt`Search archived projects and chats`}
                  aria-label={gt`Search archived projects and chats`}
                  className="h-9 w-full rounded-lg border border-input bg-background ps-9 pe-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                />
                {aPesquisar ? (
                  <button
                    type="button"
                    aria-label={gt`Clear search`}
                    onClick={() => setPesquisa("")}
                    className="absolute end-2 inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                ) : null}
              </div>

              <div
                role="tablist"
                aria-label={gt`Archive sections`}
                className="inline-flex w-fit items-center gap-1 rounded-lg bg-muted/60 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={aba === "projetos"}
                  onClick={() => setAbaEscolhida("projetos")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                    aba === "projetos"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <FolderIcon className="size-3.5" />
                  <span>
                    <T>Projects</T>
                  </span>
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-2xs tabular-nums text-muted-foreground">
                    {aPesquisar ? projetosArquivados.length : totalProjetosArquivados}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={aba === "chats"}
                  onClick={() => setAbaEscolhida("chats")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                    aba === "chats"
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <MessageSquareIcon className="size-3.5" />
                  <span>
                    <T>Chats</T>
                  </span>
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-2xs tabular-nums text-muted-foreground">
                    {aPesquisar
                      ? chatsFiltrados.soltos.length +
                        chatsFiltrados.projetos.reduce((acc, grupo) => acc + grupo.chats.length, 0)
                      : totalChatsArquivados}
                  </span>
                </button>
              </div>
            </WorkspacePageContainer>
          </div>
        ) : null}

        <ScrollArea className="min-h-0 flex-1">
          <WorkspacePageContainer className="gap-4 py-6">
            {tudoVazio ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
                {isLoading ? (
                  <Spinner size="sm" tone="muted" />
                ) : (
                  <ArchiveIcon className="size-5" />
                )}
                <p>
                  {isLoading
                    ? gt`Loading archived threads`
                    : (error ?? gt`Archived chats and projects will appear here.`)}
                </p>
              </div>
            ) : aba === "projetos" ? (
              projetosArquivados.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
                  <FolderIcon className="size-5" />
                  <p>
                    {aPesquisar
                      ? gt`No archived projects match your search.`
                      : gt`No archived projects.`}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card/40">
                  {projetosArquivados.map((grupo) => {
                    const arquivadoEm = grupo.membros
                      .map((membro) => membro.archivedAt ?? "")
                      .reduce((a, b) => (a > b ? a : b), "");
                    return (
                      <div
                        key={grupo.chave}
                        className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/40"
                      >
                        <button
                          type="button"
                          onClick={() => abrirProjetoNosChats(grupo.chave)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left outline-none focus-visible:underline"
                        >
                          <ProjectFavicon project={grupo.projeto} className="size-4 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div
                              className="truncate text-sm font-medium text-foreground"
                              dir="auto"
                            >
                              {grupo.projeto.title}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              <span>{rotuloContagemChats(grupo.chats.length)}</span>
                              {arquivadoEm ? (
                                <>
                                  <span aria-hidden>·</span>
                                  <span>
                                    <RelativeTime timestamp={arquivadoEm} />
                                  </span>
                                </>
                              ) : null}
                            </div>
                          </div>
                        </button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pendentes.has(grupo.chave)}
                          onClick={() => desarquivarSoProjeto(grupo.chave, grupo.membros)}
                        >
                          <ArchiveRestoreIcon />
                          <T>Unarchive project</T>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )
            ) : chatsFiltrados.soltos.length === 0 && chatsFiltrados.projetos.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
                <MessageSquareIcon className="size-5" />
                <p>
                  {aPesquisar ? gt`No archived chats match your search.` : gt`No archived chats`}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {chatsFiltrados.soltos.length > 0 ? (
                  <section className="overflow-hidden rounded-xl border border-border/70 bg-card/40">
                    <button
                      type="button"
                      aria-expanded={mostrarSoltosAberto}
                      onClick={() => setSoltosAberto(!mostrarSoltosAberto)}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-accent/40"
                    >
                      <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        <T>No project</T>
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                        {chatsFiltrados.soltos.length}
                      </span>
                      <ChevronDownIcon
                        aria-hidden
                        className={cn(
                          "size-4 shrink-0 text-muted-foreground transition-transform",
                          !mostrarSoltosAberto && "-rotate-90",
                        )}
                      />
                    </button>
                    {mostrarSoltosAberto ? (
                      <div className="divide-y divide-border/60 border-t border-border/60">
                        {chatsFiltrados.soltos.map(linhaDeChat)}
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {chatsFiltrados.projetos.map((grupo) => {
                  const aberto = aPesquisar || abertos.has(grupo.chave);
                  return (
                    <section
                      key={grupo.chave}
                      ref={(node) => {
                        if (node) secoesRef.current.set(grupo.chave, node);
                        else secoesRef.current.delete(grupo.chave);
                      }}
                      className={cn(
                        "overflow-hidden rounded-xl border bg-card/40 transition-colors",
                        chaveFocada === grupo.chave ? "border-ring/60" : "border-border/70",
                      )}
                    >
                      <div className="flex items-center gap-2 px-4 py-3 hover:bg-accent/40">
                        <button
                          type="button"
                          aria-expanded={aberto}
                          onClick={() => alternarGrupo(grupo.chave)}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none"
                        >
                          <ProjectFavicon project={grupo.projeto} className="size-4 shrink-0" />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
                            {grupo.projeto.title}
                          </span>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                            {grupo.chats.length}
                          </span>
                          <ChevronDownIcon
                            aria-hidden
                            className={cn(
                              "size-4 shrink-0 text-muted-foreground transition-transform",
                              !aberto && "-rotate-90",
                            )}
                          />
                        </button>
                        {grupo.arquivado ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={pendentes.has(grupo.chave)}
                            onClick={() => desarquivarSoProjeto(grupo.chave, grupo.membros)}
                          >
                            <ArchiveRestoreIcon />
                            <T>Unarchive project</T>
                          </Button>
                        ) : null}
                      </div>
                      {aberto ? (
                        <div className="divide-y divide-border/60 border-t border-border/60">
                          {grupo.chats.length > 0 ? (
                            grupo.chats.map(linhaDeChat)
                          ) : (
                            <SettingsRow
                              title={gt`No archived chats`}
                              description={gt`The project is archived. Unarchive it to see it in the sidebar again.`}
                            />
                          )}
                        </div>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
      {dialogo}
    </AppRouteModal>
  );
}
