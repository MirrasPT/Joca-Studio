import "~/index.css";

import { JOCA_AREA_TEXTS } from "@t3tools/client-runtime/joca/textos";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  EnvironmentId,
  GitCommandError,
  MessageId,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import {
  getGT,
  getMessages,
  getTranslationsSnapshot,
  mSource,
  msg,
  useGT,
  useMessages,
} from "gt-react";
import { createRef, useEffect, type ComponentProps, type ReactElement } from "react";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import readme from "../../../../../README.md?raw";
import { act, render } from "../../../test/render";
import { toBranchActionErrorMessage } from "../../components/BranchToolbar.logic";
import {
  checkoutFailureDescription,
  readableFailure,
} from "../../components/pullRequest/pullRequestDetail.logic";
import fonte from "../../i18n/translations/en.json";
import ChatMarkdown from "../../components/ChatMarkdown";
import type { CommandPaletteActionItem } from "../../components/CommandPalette.logic";
import { CommandPaletteContent } from "../../components/CommandPaletteContent";
import { CommandPaletteResults } from "../../components/CommandPaletteResults";
import { ThreadHoverCard } from "../../components/ThreadHoverCard";
import { MessagesTimeline } from "../../components/chat/MessagesTimeline";
import { ProviderInstanceCard } from "../../components/settings/ProviderInstanceCard";
import { ShellCommandBlock } from "../../components/chat/ShellCommandBlock";
import VirtualTablePreview from "../../components/files/VirtualTablePreview";
import { CommandDialog, CommandDialogPopup } from "../../components/ui/command";
import { Dialog, DialogPopup } from "../../components/ui/dialog";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../../session-logic";
import { JocaVoltarVersaoRow } from "../atualizacoes/VoltarVersao";
import { PaginaCofre } from "../cofre/PaginaCofre";
import { EditProjectDialogBody } from "../sidebar/EditProjectDialog";
import { criarCamada } from "./camada";
import { criarTradutor, type DicionarioJson } from "./dicionario";
import marcaEn from "./marca-en.json";
import marcaServidor from "./marca-servidor.json";
import pt from "./pt-PT.json";
import { definirTextoDoEcra, textoDoEcra } from "./texto";

const marca = [marcaEn as DicionarioJson, marcaServidor as DicionarioJson];
const N1 =
  "Everything is stopped, so this chat did not start. Press Resume in Settings → Assistants, then send the message again.";
const linguas = [
  { lingua: "en", tradutor: criarTradutor(...marca), frase: "Open project", erro: N1 },
  {
    lingua: "pt-PT",
    tradutor: criarTradutor(...marca, pt as DicionarioJson, JOCA_AREA_TEXTS),
    frase: "Abrir projeto",
    erro: JOCA_AREA_TEXTS.exatas[N1]!,
  },
];

const TITULOS = [
  "Thread on memory leaks",
  "New project",
  "Settings → Providers",
  "the user.",
  "Read only",
  "Open thread in T3 Code",
];
const DIFF = [
  "diff --git a/src/thread.ts b/src/thread.ts",
  "-const title = 'New thread in T3 Code';",
  "+const title = 'Open project';",
  " the user.",
].join("\n");
const SAIDA = [
  "$ t3 serve",
  "Error: Could not connect to T3 Code.",
  "  at Thread.run (C:\\Users\\dev\\thread.ts:3)",
  "Read only",
  "Try again.",
].join("\n");
const LINHAS = [...readme.split(/\r?\n/), ...DIFF.split("\n"), ...SAIDA.split("\n"), ...TITULOS];

const ATRIBUTOS = ["title", "aria-label", "placeholder", "alt"];
const visto = () => ({
  texto: document.body.textContent,
  atributos: [...document.body.querySelectorAll("*")].flatMap((el) =>
    ATRIBUTOS.map((nome) => el.getAttribute(nome)).filter((valor) => valor !== null),
  ),
});

/** What the page shows before and after the translator goes over it, as it does in the app. */
function traduzir(tradutor: ReturnType<typeof criarTradutor>) {
  const antes = visto();
  // The layer goes over what is already on the page before it returns.
  criarCamada(document.body, tradutor).parar();
  return { antes, depois: visto() };
}

const janela = (filho: ReactElement) => (
  <div style={{ height: 1600, width: 900, display: "flex", flexDirection: "column" }}>{filho}</div>
);

const erroDaApp = {
  position: 0,
  visibility: "local",
  sourceThreadId: "thread-conteudo",
  sourceItemId: "erro",
  item: {
    id: "erro",
    threadId: "thread-conteudo",
    runId: "run-erro",
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    type: "error",
    status: "failed",
    title: null,
    startedAt: DateTime.makeUnsafe("2026-03-17T19:12:28.000Z"),
    completedAt: DateTime.makeUnsafe("2026-03-17T19:12:29.000Z"),
    updatedAt: DateTime.makeUnsafe("2026-03-17T19:12:29.000Z"),
    failure: { class: "provider_error", message: N1, code: null, retryable: null },
  },
} as never;

function conversa() {
  const createdAt = "2026-03-17T19:12:28.000Z";
  const mensagem = (id: string, role: "user" | "assistant", text: string) => ({
    id,
    kind: "message",
    createdAt,
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId: null,
      createdAt,
      updatedAt: createdAt,
      streaming: false,
    },
  });
  const props = {
    isWorking: false,
    listRef: createRef(),
    latestRun: null,
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: "environment-local:thread-conteudo",
    onOpenThread: () => {},
    onForkFromRun: async () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    onImageExpand: () => {},
    activeThreadEnvironmentId: EnvironmentId.make("environment-local"),
    markdownCwd: undefined,
    resolvedTheme: "light",
    timestampFormat: "locale",
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 0,
    emptyPlaceholderInset: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
    timelineEntries: [
      // One tool between two messages is a row of its own; several fold into a group.
      ...TITULOS.flatMap((titulo, i) => [
        mensagem(`pessoa-${i}`, "user", titulo),
        {
          id: `ferramenta-${i}`,
          kind: "work",
          createdAt,
          entry: { id: `ferramenta-${i}`, createdAt, label: titulo, tone: "tool" },
        },
      ]),
      mensagem("assistente", "assistant", TITULOS.join("\n\n")),
      ...deriveTimelineEntriesFromVisibleTurnItems({
        visibleTurnItems: [erroDaApp],
        optimisticMessages: [],
      }),
    ],
  } as unknown as ComponentProps<typeof MessagesTimeline>;
  return janela(<MessagesTimeline {...props} />);
}

const SO_CONTEUDO: ReadonlyArray<readonly [string, () => ReactElement]> = [
  ["a README in a message", () => <ChatMarkdown text={readme} cwd={undefined} />],
  [
    "a diff in a message",
    () => <ChatMarkdown text={`\`\`\`diff\n${DIFF}\n\`\`\``} cwd={undefined} />,
  ],
  [
    "what a command printed",
    () => <ShellCommandBlock command={TITULOS[0]}>{SAIDA}</ShellCommandBlock>,
  ],
  [
    "the lines of a file",
    () =>
      janela(
        <VirtualTablePreview
          name="README.md"
          count={LINHAS.length}
          columns={1}
          getRows={(pagina) => (pagina === 0 ? LINHAS.map((linha) => [linha]) : [])}
        />,
      ),
  ],
  [
    "chat titles",
    () => (
      <>
        {TITULOS.map((titulo) => (
          <ThreadHoverCard key={titulo} title={titulo}>
            <span />
          </ThreadHoverCard>
        ))}
      </>
    ),
  ],
];

describe.each(linguas)("in $lingua", ({ lingua, tradutor, frase, erro }) => {
  it.each(SO_CONTEUDO)("leaves %s exactly as it was written", async (_, ecra) => {
    await using _screen = await render(ecra(), { locale: lingua });
    const { antes, depois } = traduzir(tradutor);
    expect(depois.texto).toBe(antes.texto);
    for (const texto of [...TITULOS, ...LINHAS]) {
      if (antes.atributos.includes(texto)) expect(depois.atributos).toContain(texto);
    }
  });

  it("leaves the messages and tool rows of a chat as they were written", async () => {
    await using screen = await render(conversa(), { locale: lingua });
    // Each tool is folded under how long its turn took.
    await vi.waitFor(async () => {
      const [dobra] = screen.container.querySelectorAll<HTMLElement>(
        'button[aria-expanded="false"]',
      );
      if (dobra) await act(() => dobra.click());
      expect(dobra).toBeUndefined();
    });
    const { antes, depois } = traduzir(tradutor);
    // A tool row starts with a capital letter.
    const contar = (texto: string | null, titulo: string) =>
      texto!.toLowerCase().split(titulo.toLowerCase()).length;
    for (const titulo of TITULOS) {
      expect(contar(antes.texto, titulo), titulo).toBeGreaterThan(3);
      expect(contar(depois.texto, titulo), titulo).toBe(contar(antes.texto, titulo));
    }
    // What the app says about a turn that did not start is a phrase of its own.
    expect(depois.texto).toContain(erro);
  });

  it("translates a command of the app, not a chat with the same words", async () => {
    const item = (value: string, nome: boolean): CommandPaletteActionItem => ({
      kind: "action",
      value,
      title: "Open project",
      ...(nome ? { titleIsName: true as const } : {}),
      searchTerms: ["Open project"],
      icon: null,
      run: async () => {},
    });
    const groups = [
      { value: "g", label: "Actions", items: [item("app", false), item("chat", true)] },
    ];
    await using _screen = await render(
      <CommandDialog open>
        <CommandDialogPopup aria-label="Command palette" data-command-palette="true">
          <CommandPaletteContent items={groups} inputProps={{}}>
            <CommandPaletteResults
              groups={groups}
              isActionsOnly={false}
              keybindings={[]}
              onExecuteItem={() => {}}
            />
          </CommandPaletteContent>
        </CommandDialogPopup>
      </CommandDialog>,
      { locale: lingua },
    );
    traduzir(tradutor);
    const linhas = [
      ...document.querySelectorAll('[role="option"], [data-slot="command-item"]'),
    ].map((linha) => linha.textContent);
    expect(linhas).toEqual([frase, "Open project"]);
  });
});

/** A catalog entry's words, without the names of its values: `["threads"]`, `{threads}`. */
const palavrasDe = (entrada: unknown) =>
  JSON.stringify(entrada).replace(/\["\w+"(\]|,"(plural|select|selectordinal)",)|\{\w+\}/g, " ");

it("says «chat» and «Joca Studio» in every phrase of the app in English", async () => {
  await using _screen = await render(null, { locale: "en" });
  const { en } = await getTranslationsSnapshot("en");
  // Every notice made with `gt` or `msg` reads one of these, so none is left out.
  expect(Object.keys(en ?? {})).toHaveLength(Object.keys(fonte).length);
  const doT3 = Object.values(en ?? {})
    .map(palavrasDe)
    .filter((frase) => /\bthreads?\b|(?<!original )\bT3 Code\b/i.test(frase));
  expect(doT3).toEqual([]);
});

/** What the app raises with `gt` and `msg`, from a component and from outside one. */
function AvisosDaApp({ nome, abrir }: { readonly nome: string; readonly abrir: string[] }) {
  const gt = useGT();
  const m = useMessages();
  useEffect(() => {
    const avisar = async () => {
      const gtFora = await getGT();
      const mFora = await getMessages();
      abrir.push(
        toastManager.add({
          type: "error",
          title: gt`Failed to delete thread`,
          description: gt`Delete thread "${{ title: nome }}"?`,
          timeout: 0,
        }),
        toastManager.add({
          type: "warning",
          title: m(msg`Update this environment's T3 Code server to use side chats.`),
          description: gtFora`Open parent thread: ${{ title: nome }}`,
          timeout: 0,
        }),
        toastManager.add({
          type: "info",
          title: mFora(msg`Failed to delete thread`),
          description: nome,
          timeout: 0,
        }),
      );
    };
    void avisar();
  }, [abrir, gt, m, nome]);
  return null;
}

const DA_APP = {
  en: (nome: string) => ({
    titulos: [
      "Failed to delete chat",
      "Failed to delete chat",
      "Update this environment's Joca Studio server to use side chats.",
    ],
    descricoes: [`Delete chat "${nome}"?`, nome, `Open parent chat: ${nome}`],
  }),
  "pt-PT": (nome: string) => ({
    titulos: [
      "Atualiza o servidor Joca Studio deste ambiente para usar chats laterais.",
      "Falha ao apagar o chat",
      "Falha ao apagar o chat",
    ],
    descricoes: [`Abrir chat principal: ${nome}`, `Apagar chat "${nome}"?`, nome],
  }),
};

// Chats named with words the app swaps or translates.
const NOMES = ["Thread safety", "Start the server", "T3 notes"];

const lidosNoAviso = (parte: string) =>
  [...document.querySelectorAll(`[data-slot="toast-${parte}"]`)]
    .map((el) => el.textContent)
    .toSorted();

describe.each(linguas)("the app's notices in $lingua", ({ lingua, tradutor }) => {
  it.each(NOMES)("keep the name «%s» inside their own words", async (nome) => {
    const avisos: string[] = [];
    onTestFinished(() => avisos.forEach((aviso) => toastManager.close(aviso as never)));
    await using _screen = await render(
      <ToastProvider>
        <AvisosDaApp nome={nome} abrir={avisos} />
      </ToastProvider>,
      { locale: lingua },
    );
    await vi.waitFor(() => expect(lidosNoAviso("title")).toHaveLength(3));
    traduzir(tradutor);
    const { titulos, descricoes } = DA_APP[lingua as keyof typeof DA_APP](nome);
    expect(lidosNoAviso("title")).toEqual(titulos.toSorted());
    expect(lidosNoAviso("description")).toEqual(descricoes.toSorted());
  });

  it("swaps the app's part of a failure and leaves what Git printed", () => {
    definirTextoDoEcra(tradutor);
    onTestFinished(() => definirTextoDoEcra(() => null));
    const daApp = "Failed to revert thread state.";
    const doGit = "fatal: 'thread' is not a T3 Code repository";
    const esperado = tradutor(daApp);
    expect(esperado).toContain("chat");
    const falhaDoGit = (detail: string) =>
      new GitCommandError({ operation: "test", command: "git", cwd: "/repo", detail });
    expect([daApp, doGit].map((texto) => readableFailure(new Error(texto), "hint"))).toEqual([
      esperado,
      doGit,
    ]);
    expect([daApp, doGit].map((t) => toBranchActionErrorMessage(falhaDoGit(t), mSource))).toEqual([
      esperado,
      doGit,
    ]);
    expect([daApp, doGit].map((t) => checkoutFailureDescription(falhaDoGit(t), mSource))).toEqual([
      esperado,
      doGit,
    ]);
  });
});

it("says why a provider is unavailable in the screen's language", async () => {
  const { tradutor } = linguas[1]!;
  definirTextoDoEcra(tradutor);
  onTestFinished(() => definirTextoDoEcra(() => null));
  const motivo = "Claude Agent CLI is installed but failed to run.";
  const instanceId = ProviderInstanceId.make("claudeAgent");
  const driver = ProviderDriverKind.make("claudeAgent");
  await using _screen = await render(
    <ProviderInstanceCard
      mode="list"
      instanceId={instanceId}
      instance={{ driver }}
      driverOption={undefined}
      liveProvider={{
        instanceId,
        driver,
        enabled: true,
        installed: true,
        version: null,
        status: "error",
        auth: { status: "unknown" },
        message: motivo,
        checkedAt: "2026-12-25T00:00:00.000Z",
        models: [],
        slashCommands: [],
        skills: [],
      }}
      onUpdate={() => Promise.resolve(true)}
      hiddenModels={[]}
      favoriteModels={[]}
      modelOrder={[]}
      onHiddenModelsChange={() => {}}
      onFavoriteModelsChange={() => {}}
      onToggleFavorite={() => {}}
      onModelOrderChange={() => {}}
    />,
    { locale: "pt-PT" },
  );
  const linha = () => document.querySelector('[aria-live="polite"]')!;
  await vi.waitFor(() => expect(linha().textContent).toContain(" · "));
  criarCamada(document.body, tradutor).parar();
  expect(linha().textContent).toBe(`Indisponível · ${JOCA_AREA_TEXTS.exatas[motivo]}`);
});

it("does not list the internal names of what a newer version changed", async () => {
  const anterior = { state: "incompatible", version: "1.0.0", migrations: ["joca_1234_fixture"] };
  Object.assign(window, {
    jocaDesktop: {
      atualizacoes: { previous: () => Promise.resolve(anterior), goBack: () => Promise.resolve() },
    },
  });
  onTestFinished(() => void Reflect.deleteProperty(window, "jocaDesktop"));
  await using screen = await render(<JocaVoltarVersaoRow />);
  await expect.element(screen.getByText(/can't read your data/)).toBeVisible();
  expect(document.body.textContent).not.toContain("joca_1234_fixture");
});

// Chats that people named with the words of the app.
const CHATS = ["Start the server", "New project", "Read only", "Open project", "Update the docs"];
const GUARDADA = { en: "Password saved", "pt-PT": "Palavra-passe guardada" } as Record<
  string,
  string
>;

describe.each(linguas)("a notice in $lingua", ({ lingua, tradutor, erro }) => {
  it.each(CHATS)("keeps the chat «%s» and says the app's own words", async (chat) => {
    definirTextoDoEcra(tradutor);
    onTestFinished(() => definirTextoDoEcra(() => null));
    const avisos = [
      toastManager.add({
        type: "success",
        title: textoDoEcra("Password saved"),
        description: chat,
        timeout: 0,
      }),
      toastManager.add({
        type: "error",
        title: chat,
        description: thrownErrorMessage(new Error(N1), mSource),
        timeout: 0,
      }),
    ];
    onTestFinished(() => avisos.forEach((aviso) => toastManager.close(aviso)));
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>, { locale: lingua });
    const lidos = (parte: string) =>
      [...document.querySelectorAll(`[data-slot="toast-${parte}"]`)]
        .map((el) => el.textContent)
        .toSorted();
    await vi.waitFor(() => expect(lidos("title")).toHaveLength(2));
    traduzir(tradutor);
    expect(lidos("title")).toEqual([chat, GUARDADA[lingua]].toSorted());
    expect(lidos("description")).toEqual([chat, erro].toSorted());
  });
});

const titulos = () =>
  [...document.querySelectorAll('[data-slot="toast-title"]')]
    .map((el) => el.textContent)
    .toSorted();

// These screens hand their title to a helper, which raises the notice.
describe("titles a screen hands to a helper, in Portuguese", () => {
  const { tradutor } = linguas[1]!;
  const emPortugues = () => {
    definirTextoDoEcra(tradutor);
    onTestFinished(() => definirTextoDoEcra(() => null));
    onTestFinished(() => toastManager.close());
  };

  it("says what failed in the saved passwords", async () => {
    emPortugues();
    const falha = () => Promise.reject(new Error("boom"));
    const lista = {
      estado: "pronto",
      entradas: [
        { id: "1", origin: "https://exemplo.pt", username: "ana", createdAt: 0, updatedAt: 0 },
      ],
      nunca: ["https://outro.pt"],
    };
    Object.assign(window, {
      jocaDesktop: {
        listSavedPasswords: () => Promise.resolve(lista),
        showSavedPassword: falha,
        editSavedPassword: falha,
        removeSavedPassword: falha,
        forgetNeverSaveSite: falha,
        answerPasswordOffer: falha,
        fillSavedPassword: falha,
        onPasswordOffer: () => () => {},
        onPasswordSuggestion: () => () => {},
      },
    });
    onTestFinished(() => void delete (window as { jocaDesktop?: unknown }).jocaDesktop);
    await using screen = await render(
      <ToastProvider>
        <PaginaCofre />
      </ToastProvider>,
      { locale: "pt-PT" },
    );
    await screen.getByRole("button", { name: "Offer again" }).click();
    await screen.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await vi.waitFor(() =>
      expect(titulos()).toEqual([
        "Não foi possível alterar o site",
        "Não foi possível apagar a palavra-passe",
      ]),
    );
  });

  it("says what failed when a project is saved", async () => {
    emPortugues();
    const group = {
      projectKey: "farol",
      // The trailing space makes the name a change, with nothing to type in a read-only form.
      displayName: "Farol ",
      environmentId: EnvironmentId.make("casa"),
      id: "farol",
      workspaceRoot: "/farol",
      projectIcon: null,
      memberProjects: [
        {
          environmentId: EnvironmentId.make("casa"),
          id: "farol",
          workspaceRoot: "/farol",
          environmentLabel: null,
        },
      ],
    };
    await using _screen = await render(
      <ToastProvider>
        <Dialog open>
          <DialogPopup>
            <EditProjectDialogBody
              group={group as never}
              onClose={() => {}}
              onMoreSettings={() => {}}
            />
          </DialogPopup>
        </Dialog>
      </ToastProvider>,
      { locale: "pt-PT" },
    );
    await vi.waitFor(() => expect(document.querySelector("form")).not.toBeNull());
    document.querySelector("form")!.requestSubmit();
    await vi.waitFor(() => expect(titulos()).toEqual(["Não foi possível guardar o projeto"]));
  });
});
