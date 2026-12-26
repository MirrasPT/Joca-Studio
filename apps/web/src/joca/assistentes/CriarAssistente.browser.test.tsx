import { AssistantId, EnvironmentId, type JocaAssistantCreateInput } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import type { Resultado } from "../assistente/avisos/rpc";
import { JanelaDeCriar } from "./CriarAssistente";
import type { criarAssistente } from "./dados";
import type { ListaDosAssistentes, MaquinaDosAssistentes } from "./lista";

const CASA = EnvironmentId.make("casa");
const PORTATIL = EnvironmentId.make("portatil");

const criar = vi.fn<typeof criarAssistente>();
const fechar = vi.fn();
const abrir = vi.fn(async () => {});

const maquina = (environmentId: EnvironmentId, ligada = true): MaquinaDosAssistentes => ({
  environmentId,
  label: environmentId,
  ligada,
  pronta: ligada,
  temLista: true,
  aviso: null,
});
const lista = (
  maquinas: ReadonlyArray<MaquinaDosAssistentes>,
  assistentes: ListaDosAssistentes["assistentes"] = [],
): ListaDosAssistentes => ({ porDescobrir: false, maquinas, assistentes });

const janela = (daCasa: ListaDosAssistentes) => (
  <JanelaDeCriar
    aberta
    lista={daCasa}
    gerem={new Set([CASA, PORTATIL])}
    criar={criar}
    abrir={abrir}
    onFechar={fechar}
  />
);
async function abrirJanela(inicial: ListaDosAssistentes) {
  for (const espia of [criar, fechar, abrir]) espia.mockClear();
  const screen = await render(janela(inicial));
  await userEvent.fill(page.getByLabelText("Name"), "Ana");
  await userEvent.fill(page.getByLabelText("What it does"), "Lê as notícias.");
  return screen;
}
const assistenteFeito = (requestId: string) =>
  ({
    id: AssistantId.make(requestId),
    name: "Ana",
    state: "ready",
    mainThreadId: null,
  }) as ListaDosAssistentes["assistentes"][number]["assistente"];
const naLista = (
  assistente: ListaDosAssistentes["assistentes"][number]["assistente"],
): ListaDosAssistentes["assistentes"][number] => ({
  assistente,
  environmentId: CASA,
  maquina: "casa",
  ligada: true,
  suspenso: false,
  aApagar: false,
  pedidos: 0,
  importacao: null,
});
const pedido = (vez: number) => criar.mock.calls[vez] as [EnvironmentId, JocaAssistantCreateInput];
const botaoCriar = page.getByRole("button", { name: "Create assistant" });

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the window is rendered without a connection, so this computer's id comes from here.
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => CASA,
}));

it("keeps the text and its machine when the connection drops, and says why it can't create", async () => {
  await using screen = await abrirJanela(lista([maquina(CASA), maquina(PORTATIL)]));
  await screen.rerender(janela(lista([maquina(CASA, false), maquina(PORTATIL)])));

  await expect.element(page.getByText(/The connection to casa is down/)).toBeVisible();
  await expect.element(botaoCriar).toBeDisabled();
  await expect.element(page.getByLabelText("What it does")).toHaveValue("Lê as notícias.");

  // Even the only machine: the form stays where it was.
  await screen.rerender(janela(lista([maquina(CASA, false)])));
  await expect.element(page.getByLabelText("Name")).toHaveValue("Ana");

  await screen.rerender(janela(lista([maquina(CASA)])));
  await expect.element(botaoCriar).toBeEnabled();
});

it("asks a second machine with another id, and only after the person picked it", async () => {
  await using screen = await abrirJanela(lista([maquina(CASA), maquina(PORTATIL)]));
  const falha: Resultado<never> = { _tag: "Failure", error: "Connection lost." };
  criar.mockResolvedValue(falha);
  await botaoCriar.click();
  await expect.element(page.getByRole("button", { name: "Try again" })).toBeEnabled();

  await screen.rerender(janela(lista([maquina(CASA, false), maquina(PORTATIL)])));
  await expect.element(page.getByRole("button", { name: "Try again" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Machine it lives on" }).click();
  await page.getByRole("option", { name: "portatil" }).click();
  await botaoCriar.click();
  await vi.waitFor(() => expect(criar).toHaveBeenCalledTimes(2));

  expect([pedido(0)[0], pedido(1)[0]]).toEqual([CASA, PORTATIL]);
  expect(pedido(1)[1].requestId).not.toBe(pedido(0)[1].requestId);
});

it("opens the assistant the machine made when only the answer was lost", async () => {
  await using screen = await abrirJanela(lista([maquina(CASA)]));
  criar.mockResolvedValue({ _tag: "Failure", error: "Connection lost." });
  await botaoCriar.click();
  await expect.element(page.getByRole("button", { name: "Try again" })).toBeEnabled();

  const feito = assistenteFeito(pedido(0)[1].requestId);
  await screen.rerender(janela(lista([maquina(CASA)], [naLista(feito)])));
  // Nothing changed since the request: it only opens, and nothing is written over.
  await page.getByRole("button", { name: "Open the assistant" }).click();
  await vi.waitFor(() => expect(abrir).toHaveBeenCalledOnce());
  expect(criar).toHaveBeenCalledOnce();
});

it("sends again what the person changed since the answer was lost", async () => {
  await using screen = await abrirJanela(lista([maquina(CASA)]));
  criar.mockResolvedValue({ _tag: "Failure", error: "Connection lost." });
  await botaoCriar.click();
  await expect.element(page.getByRole("button", { name: "Try again" })).toBeEnabled();

  const { requestId } = pedido(0)[1];
  const feito = assistenteFeito(requestId);
  await screen.rerender(janela(lista([maquina(CASA)], [naLista(feito)])));
  await userEvent.fill(page.getByLabelText("What it does"), "Lê as notícias e o tempo.");
  criar.mockResolvedValue({ _tag: "Success", value: { assistant: feito } });
  await page.getByRole("button", { name: "Open the assistant" }).click();
  await vi.waitFor(() => expect(abrir).toHaveBeenCalledOnce());
  // The same request, so the machine answers with the one it has.
  expect(pedido(1)[1]).toMatchObject({ requestId, instructions: "Lê as notícias e o tempo." });
});

it("asks before throwing the text away, and never closes while creating", async () => {
  await using _screen = await abrirJanela(lista([maquina(CASA)]));
  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: "Keep writing" }).click();
  await expect.element(page.getByLabelText("Name")).toHaveValue("Ana");
  expect(fechar).not.toHaveBeenCalled();

  let acabar = (_: Resultado<never>) => {};
  criar.mockReturnValue(new Promise((resolve) => (acabar = resolve)));
  await botaoCriar.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Close without creating?")).not.toBeInTheDocument();
  expect(fechar).not.toHaveBeenCalled();
  await act(() => acabar({ _tag: "Failure", error: "No." }));

  await userEvent.keyboard("{Escape}");
  await page.getByRole("button", { name: "Close and discard" }).click();
  expect(fechar).toHaveBeenCalledOnce();
});

it("asks on «Cancel» too, before throwing the text away", async () => {
  await using _screen = await abrirJanela(lista([maquina(CASA)]));
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByText("Close without creating?")).toBeVisible();
  expect(fechar).not.toHaveBeenCalled();
});

it("offers another machine while this computer is still connecting", async () => {
  const aLigar = { ...maquina(CASA, false), aviso: "connecting" as const };
  await using screen = await abrirJanela(lista([aLigar, maquina(PORTATIL)]));
  const escolha = page.getByRole("combobox", { name: "Machine it lives on" });

  await expect.element(page.getByText("Connecting to casa…")).toBeVisible();
  await expect.element(escolha).toHaveTextContent("casa");
  await expect.element(botaoCriar).toBeDisabled();

  // It never got there: the other one takes its place, as it did before.
  const desligada = { ...maquina(CASA, false), aviso: "off" as const };
  await screen.rerender(janela(lista([desligada, maquina(PORTATIL)])));
  await expect.element(botaoCriar).toBeEnabled();
  await expect.element(page.getByText("Connecting to casa…")).not.toBeInTheDocument();
});
