import type { JocaActivitySnapshot } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

const snapshot = {
  done: [],
  doing: [
    {
      threadId: "t1",
      title: "Faturas de novembro",
      origin: { type: "chat", threadId: "t1", title: "Faturas" },
      state: "working",
      since: "2026-11-30T10:00:00.000Z",
    },
  ],
  next: [{ routineId: "r1", name: "Email", nextRunAt: "2026-11-30T18:00:00.000Z" }],
  retentionDays: 90,
} as unknown as JocaActivitySnapshot;

const rpc = vi.hoisted(() => ({
  useAtividadeDoJoca: vi.fn(),
  usePodeOperar: vi.fn(() => true),
  pararAtividade: vi.fn(),
  lerHistorico: vi.fn(),
}));
vi.mock(import("./rpc"), () => rpc as never);
vi.mock(import("../avisos/rpc"), () => ({ avisarSeFalhou: () => true }) as never);

import { render } from "../../../../test/render";
import { PainelAtividade } from "./PainelAtividade";

function setup() {
  rpc.useAtividadeDoJoca.mockReturnValue({ data: snapshot, error: null, refresh: () => {} });
  rpc.pararAtividade.mockReset();
  rpc.pararAtividade.mockResolvedValue({ _tag: "Success", value: {} });
}

it("Stop asks the server to stop that thread, and Stop routine turns the routine off", async () => {
  setup();
  await using screen = await render(<PainelAtividade />);
  const fio = screen.getByRole("listitem", { name: "Faturas de novembro" });
  await expect.element(fio.getByText("From chat «Faturas»", { exact: false })).toBeVisible();
  await fio.getByRole("button", { name: "Stop" }).click();
  expect(rpc.pararAtividade).toHaveBeenCalledWith({ type: "thread", threadId: "t1" });
  await expect.element(fio.getByRole("button", { name: "Stop" })).toBeDisabled();

  await screen
    .getByRole("listitem", { name: "Email" })
    .getByRole("button", { name: "Stop routine" })
    .click();
  expect(rpc.pararAtividade).toHaveBeenCalledWith({ type: "routine", routineId: "r1" });
});
