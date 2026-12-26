import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

const environmentId = EnvironmentId.make("environment-local");
const chatDoJoca = { environmentId, threadId: ThreadId.make("thread-joca") };

const estado = vi.hoisted(() => ({
  chat: null as unknown,
  avisos: null as unknown,
  workers: [] as unknown[],
  fala: null as unknown,
  falaInput: null as unknown,
  ouvintesDaFala: new Set<() => void>(),
}));

// A janela flutuante nunca monta o chat nem o marcador de visita: se montar, o teste falha.
const proibidos = vi.hoisted(() => ({
  chatView: vi.fn(() => {
    throw new Error("ChatView must never render in the JOCA floating window");
  }),
  watermark: vi.fn(() => {
    throw new Error("ThreadVisitWatermark must never render in the JOCA floating window");
  }),
}));
vi.mock(import("../../components/ChatView"), () => ({ default: proibidos.chatView as never }));
vi.mock(import("../../components/chat/ThreadVisitWatermark"), () => ({
  ThreadVisitWatermark: proibidos.watermark as never,
}));

vi.mock(import("./chat"), async (importOriginal) => ({
  ...(await importOriginal()),
  useChatDoJoca: (() => ({
    environmentId,
    root: "C:\\Users\\dono\\.joca-studio\\joca",
    projeto: null,
    chat: estado.chat,
  })) as never,
}));
vi.mock(import("../../state/shell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentShellStatus: (() => "live") as never,
}));
const avisosRpc = vi.hoisted(() => ({
  decidirAviso: vi.fn(),
  marcarVistos: vi.fn(async () => ({ _tag: "Success", value: undefined })),
}));
vi.mock(import("./avisos/rpc"), () => ({
  useAvisosDoJoca: (() => ({ data: estado.avisos })) as never,
  decidirAviso: avisosRpc.decidirAviso as never,
  marcarVistos: avisosRpc.marcarVistos as never,
}));
vi.mock(import("./atividade/rpc"), () => ({
  useAtividadeDoJoca: (() => ({ data: { workers: estado.workers } })) as never,
}));
// O ditado muda por fora do React (a sessão de voz do T3): o falso também, por uma loja externa.
vi.mock(import("../../speech/useTextFieldSpeech"), async () => {
  const { useSyncExternalStore } = await import("react");
  const subscrever = (ouvinte: () => void) => {
    estado.ouvintesDaFala.add(ouvinte);
    return () => estado.ouvintesDaFala.delete(ouvinte);
  };
  return {
    useTextFieldSpeech: ((input: unknown) => {
      estado.falaInput = input;
      return useSyncExternalStore(subscrever, () => estado.fala);
    }) as never,
  };
});

import { act, render, stubGlobal } from "../../../test/render";
import { JanelaDoJocaVista } from "./JanelaDoJoca";

function mudarFala(nova: unknown) {
  return act(() => {
    estado.fala = nova;
    for (const ouvinte of estado.ouvintesDaFala) ouvinte();
  });
}

function fala(fase = "idle", preview: { committed: string; tentative: string } | null = null) {
  return {
    state: { phase: fase, error: null, errorAction: null },
    preview,
    level: 0.4,
    available: true,
    recordingStartedAt: null,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    cancel: vi.fn(),
    submitAfterDictation: vi.fn(),
  };
}

function ponte(menu: unknown = { id: null }) {
  const ouvintes = { falar: null as null | (() => void) };
  return {
    ouvintes,
    syncAssistantWindow: vi.fn(async () => ({ openChat: false })),
    setAssistantLayout: vi.fn(async () => ({ lado: "esquerda", vertical: "cima" })),
    dragAssistantWindow: vi.fn(async () => ({ lado: "esquerda", vertical: "cima" })),
    setAssistantMouseThrough: vi.fn(async () => undefined),
    showAssistantMenu: vi.fn(async () => menu),
    openAssistantInMain: vi.fn(async () => undefined),
    onAssistantOpenRequested: vi.fn(() => () => {}),
    onAssistantTalk: vi.fn((ouvinte: () => void) => {
      ouvintes.falar = ouvinte;
      return () => {};
    }),
    readAssistantHotkey: vi.fn(async () => ({
      accelerator: "Control+Alt+Space",
      registered: true,
      janela: true,
      platform: "win32",
    })),
    signJocaApproval: vi.fn(),
    jocaBiometrics: vi.fn(),
  };
}

const aviso = (id: string, createdAt: string, type: string) => ({
  id,
  kind: "needsYou",
  status: "open",
  title: `Aviso ${id}`,
  body: "",
  createdAt,
  urgent: true,
  quiet: false,
  source: { type: type === "payment" ? "payment" : "rule" },
  action:
    type === "payment"
      ? { type: "payment", paymentId: "pay-1" }
      : { type: "rule", requestId: "r", threadId: "t1", actionKind: "email" },
});

/** Cada teste começa do mesmo sítio: o chat do JOCA existe, sem avisos nem trabalhadores, sem ditado. */
function cenario(muda: Partial<typeof estado> = {}) {
  Object.assign(estado, {
    chat: chatDoJoca,
    avisos: { notices: [], openCount: 0 },
    workers: [],
    fala: fala(),
    falaInput: null,
    ...muda,
  });
}

it("mounts closed, opens on a click and closes with Escape, never mounting the chat", async () => {
  cenario();
  const bridge = ponte();
  using _bridge = stubGlobal("jocaDesktop", bridge);
  await using screen = await render(<JanelaDoJocaVista comSessao />);

  const olho = screen.getByRole("button", { name: "The assistant is idle" });
  await expect.element(olho).toBeVisible();
  await vi.waitFor(() =>
    expect(bridge.setAssistantLayout).toHaveBeenCalledWith(
      expect.objectContaining({ aberto: false }),
    ),
  );

  await olho.click();
  await expect.element(screen.getByRole("textbox", { name: "Write or speak…" })).toBeVisible();
  await vi.waitFor(() =>
    expect(bridge.setAssistantLayout).toHaveBeenLastCalledWith(
      expect.objectContaining({ aberto: true }),
    ),
  );
  await expect
    .element(screen.getByRole("button", { name: "Talk to the assistant" }))
    .toHaveTextContent("Ctrl+Alt+Space");

  await userEvent.keyboard("{Escape}");
  expect(proibidos.chatView).not.toHaveBeenCalled();
  expect(proibidos.watermark).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole("textbox", { name: "Write or speak…" }))
    .not.toBeInTheDocument();
});

it("without a thread yet, points to the main window for the first message", async () => {
  cenario();
  estado.chat = null;
  const bridge = ponte();
  using _bridge = stubGlobal("jocaDesktop", bridge);
  await using screen = await render(<JanelaDoJocaVista comSessao />);

  await screen.getByRole("button", { name: "The assistant is idle" }).click();
  await expect
    .element(screen.getByText("We haven't talked yet. Write the first message in the main window."))
    .toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "Write or speak…" })).toBeDisabled();
  await screen.getByRole("button", { name: "Write the first message" }).click();
  expect(bridge.openAssistantInMain).toHaveBeenCalledWith({ tipo: "chat" });
});

it("says JOCA is unavailable without a session", async () => {
  cenario();
  using _bridge = stubGlobal("jocaDesktop", ponte());
  await using screen = await render(<JanelaDoJocaVista comSessao={false} />);

  await expect
    .element(screen.getByText("The assistant isn't available on this computer yet."))
    .toBeVisible();
});

it("shows a rule or payment notice as an alert that only opens the main window's notices", async () => {
  cenario();
  estado.avisos = {
    notices: [
      aviso("regra", "2026-12-01T10:00:00.000Z", "rule"),
      aviso("pagamento", "2026-12-01T11:00:00.000Z", "payment"),
    ],
    openCount: 2,
  } as never;
  const bridge = ponte();
  using _bridge = stubGlobal("jocaDesktop", bridge);
  await using screen = await render(<JanelaDoJocaVista comSessao />);

  const olho = screen.getByRole("button", { name: "The assistant has something for you" });
  await expect.element(olho).toHaveAttribute("data-brilho");
  await expect.element(screen.getByText("Aviso pagamento")).toBeVisible();

  await screen.getByRole("button", { name: "View" }).click();
  expect(bridge.openAssistantInMain).toHaveBeenCalledWith({ tipo: "avisos", aba: "avisos" });

  await screen.getByRole("button", { name: "Later" }).click();
  await expect.element(screen.getByText("Aviso pagamento")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Aviso regra")).toBeVisible();
  await screen.getByRole("button", { name: "Later" }).click();
  await expect.element(screen.getByText("Aviso regra")).not.toBeInTheDocument();
  await expect.element(olho).toHaveAttribute("data-brilho");

  expect(avisosRpc.decidirAviso).not.toHaveBeenCalled();
  expect(bridge.signJocaApproval).not.toHaveBeenCalled();
  expect(bridge.jocaBiometrics).not.toHaveBeenCalled();
});

it("shows a worker's result with Open the chat and OK", async () => {
  cenario();
  estado.avisos = {
    notices: [
      {
        id: "r1",
        kind: "done",
        status: "open",
        title: "Checkout",
        body: "Checkout corrigido. O MB Way já paga.",
        createdAt: "2100-01-01T12:14:00.000Z",
        urgent: false,
        quiet: false,
        source: { type: "workers" },
        target: { environmentId: null, threadId: "t-worker" },
      },
    ],
    openCount: 1,
  } as never;
  const bridge = ponte();
  using _bridge = stubGlobal("jocaDesktop", bridge);
  await using screen = await render(<JanelaDoJocaVista comSessao />);

  await expect.element(screen.getByRole("heading", { name: "Checkout corrigido." })).toBeVisible();
  await screen.getByRole("button", { name: "Open the chat" }).click();
  expect(bridge.openAssistantInMain).toHaveBeenCalledWith({
    tipo: "fio",
    environmentId: null,
    threadId: "t-worker",
  });

  await screen.getByRole("button", { name: "OK" }).click();
  expect(avisosRpc.marcarVistos).toHaveBeenCalledWith([{ id: "r1", maquina: undefined }]);
  await expect
    .element(screen.getByRole("heading", { name: "Checkout corrigido." }))
    .not.toBeInTheDocument();
});

it("opens the native menu with four translated items and opens the chosen target", async () => {
  cenario();
  estado.avisos = {
    notices: [aviso("regra", "2026-12-01T10:00:00.000Z", "rule")],
    openCount: 2,
  } as never;
  const bridge = ponte({ id: "memoria" });
  using _bridge = stubGlobal("jocaDesktop", bridge);
  await using screen = await render(<JanelaDoJocaVista comSessao />);

  await screen.getByRole("button", { name: "The assistant has something for you" }).click({
    button: "right",
  });
  await vi.waitFor(() =>
    expect(bridge.openAssistantInMain).toHaveBeenCalledWith({ tipo: "memoria" }),
  );
  expect(bridge.showAssistantMenu).toHaveBeenCalledWith([
    { id: "abrirChat", label: "Open the assistant in the main window", enabled: true },
    { id: "avisos", label: "Notices (2)", enabled: true },
    { id: "atividade", label: "Activity", enabled: true },
    { id: "memoria", label: "The assistant's memory", enabled: true },
  ]);
});

it("dictates through the T3 voice input and shows what the owner says", async () => {
  cenario();
  using _bridge = stubGlobal("jocaDesktop", ponte());
  await using screen = await render(<JanelaDoJocaVista comSessao />);

  expect(estado.falaInput).toMatchObject({ ownerKey: "joca-flutuante", environmentId });

  await mudarFala(
    fala("recording", { committed: "Diz ao mercado ", tentative: "para testar o pagamento" }),
  );
  const balao = screen.getByText("Diz ao mercado para testar o pagamento");
  await expect.element(balao).toHaveAttribute("data-balao", "dono");
  await expect.element(balao).toHaveAttribute("data-vivo");
  await expect
    .element(screen.getByRole("button", { name: "The assistant is listening" }))
    .toBeVisible();
  expect(screen.container.querySelector("joca-eye")?.getAttribute("state")).toBe("listening");
});

it("the global shortcut starts dictation, and a second press sends and stops it", async () => {
  cenario();
  const bridge = ponte();
  using _bridge = stubGlobal("jocaDesktop", bridge);
  await using screen = await render(<JanelaDoJocaVista comSessao />);
  await vi.waitFor(() => expect(bridge.ouvintes.falar).not.toBeNull());

  const parado = estado.fala as ReturnType<typeof fala>;
  await act(() => bridge.ouvintes.falar?.());
  expect(parado.start).toHaveBeenCalledTimes(1);
  await expect.element(screen.getByRole("textbox", { name: "Write or speak…" })).toBeVisible();

  const aGravar = fala("recording", { committed: "olá", tentative: "" });
  await mudarFala(aGravar);
  await act(() => bridge.ouvintes.falar?.());
  expect(aGravar.submitAfterDictation).toHaveBeenCalledTimes(1);
  expect(aGravar.stop).toHaveBeenCalledTimes(1);
  expect(aGravar.start).not.toHaveBeenCalled();
});

it("asks the main process to let the mouse through only when that changes", async () => {
  cenario();
  const bridge = ponte();
  using _bridge = stubGlobal("jocaDesktop", bridge);
  await using screen = await render(<JanelaDoJocaVista comSessao />);
  const olho = screen.getByRole("button", { name: "The assistant is idle" });
  await expect.element(olho).toBeVisible();

  const caixa = olho.element().getBoundingClientRect();
  const mexer = (x: number, y: number) =>
    act(() => window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y })));

  await mexer(caixa.left - 30, caixa.top - 30);
  await mexer(caixa.left - 20, caixa.top - 20);
  await mexer(caixa.left + 32, caixa.top + 32);
  await mexer(caixa.left + 30, caixa.top + 30);
  await mexer(caixa.left - 30, caixa.top - 30);
  expect(bridge.setAssistantMouseThrough.mock.calls).toEqual([[true], [false], [true]]);
});
