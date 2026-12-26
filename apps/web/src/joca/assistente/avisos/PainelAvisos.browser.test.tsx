import type { JocaNotice, JocaNoticesSnapshot } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

const aprovacao = {
  id: "n1",
  kind: "needsYou",
  status: "open",
  title: "O JOCA quer enviar um email",
  body: "Send email to ana@exemplo.test",
  createdAt: "2026-11-30T10:00:00.000Z",
  urgent: true,
  quiet: false,
  source: { type: "checker" },
  action: { type: "approval", threadId: "t1", requestId: "q1" },
  expiresAt: "2026-12-01T10:00:00.000Z",
} as unknown as JocaNotice;

const proposta = {
  id: "n2",
  kind: "needsYou",
  status: "open",
  title: "Nova rotina",
  body: "",
  createdAt: "2026-11-30T10:05:00.000Z",
  urgent: false,
  quiet: false,
  source: { type: "proposal" },
  action: {
    type: "proposal",
    proposal: {
      operation: "create",
      routineId: null,
      threadId: null,
      before: null,
      draft: {
        name: "Preços do site",
        instructions: "Avisa-me quando aparecer «esgotado».",
        schedule: { type: "fixed_time", timeOfDay: "09:00" },
        check: { kind: "page", url: "https://exemplo.test/loja" },
      },
    },
  },
} as unknown as JocaNotice;

const snapshot = { notices: [aprovacao, proposta], openCount: 2 } as unknown as JocaNoticesSnapshot;

const rpc = vi.hoisted(() => ({
  useAvisosDoJoca: vi.fn(),
  decidirAviso: vi.fn(),
  marcarVistos: vi.fn(),
  votarPonto: vi.fn(),
  avisarSeFalhou: vi.fn(() => true),
}));
vi.mock(import("./rpc"), () => rpc as never);
const cofre = vi.hoisted(() => ({
  lerPagamento: vi.fn(async () => ({ _tag: "Failure", error: "Pedido por ler" })),
  decidirPagamento: vi.fn(),
  lerInscricao: vi.fn(),
  decidirInscricao: vi.fn(),
  usePodeDecidirNoCofre: vi.fn(() => true),
}));
vi.mock(import("../cofre/rpc"), () => cofre as never);

import { render } from "../../../../test/render";
import { PainelAvisos } from "./PainelAvisos";

const apagarFicheiros = {
  id: "n3",
  kind: "needsYou",
  status: "open",
  title: "A Bia quer apagar ficheiros",
  body: "rm -rf ../velha",
  createdAt: "2026-11-30T10:10:00.000Z",
  urgent: true,
  quiet: false,
  confirm: true,
  source: { type: "rule" },
  action: { type: "permission", requestId: "p1", assistantId: "a1", canAlways: true },
} as unknown as JocaNotice;

function servidorComAvisos(dados: JocaNoticesSnapshot = snapshot) {
  rpc.useAvisosDoJoca.mockReturnValue({ data: dados, error: null, refresh: () => {} });
  for (const fn of [rpc.decidirAviso, rpc.marcarVistos, rpc.votarPonto]) {
    fn.mockReset();
    fn.mockResolvedValue({ _tag: "Success", value: snapshot });
  }
}

it("approving a notice asks the server to decide it", async () => {
  servidorComAvisos();
  await using screen = await render(<PainelAvisos onAbrir={() => {}} />);
  const cartao = screen.getByRole("listitem", { name: "O JOCA quer enviar um email" });
  await cartao.getByRole("button", { name: "Approve" }).click();
  expect(rpc.decidirAviso).toHaveBeenCalledWith(
    { id: "n1", seen: "q1", decision: "approve" },
    undefined,
  );
});

it("a deleting request is approved only this once, and confirmed before it is sent", async () => {
  servidorComAvisos({ notices: [apagarFicheiros], openCount: 1 } as unknown as JocaNoticesSnapshot);
  await using screen = await render(<PainelAvisos onAbrir={() => {}} />);
  const cartao = screen.getByRole("listitem", { name: "A Bia quer apagar ficheiros" });
  // For good is given in the chat, never from a notice.
  expect(cartao.getByRole("button", { name: "Always allow" }).query()).toBeNull();
  await cartao.getByRole("button", { name: "Just this once" }).click();
  expect(rpc.decidirAviso).not.toHaveBeenCalled();
  await cartao.getByRole("button", { name: "Confirm" }).click();
  expect(rpc.decidirAviso).toHaveBeenCalledWith(
    { id: "n3", seen: "p1", decision: "approve", scope: "once", confirmed: true },
    undefined,
  );
});

it("a routine proposal shows its name, schedule, instructions and read-only promise", async () => {
  servidorComAvisos();
  await using screen = await render(<PainelAvisos onAbrir={() => {}} />);
  await expect.element(screen.getByText("Create routine «Preços do site»?")).toBeVisible();
  await expect.element(screen.getByText("Every day at 09:00")).toBeVisible();
  await expect.element(screen.getByText("Avisa-me quando aparecer «esgotado».")).toBeVisible();
  await expect
    .element(screen.getByText("Only read. To send, delete, publish or pay, it asks you first."))
    .toBeVisible();
});

it("a payment notice of another machine is read there", async () => {
  const pagamento = {
    ...aprovacao,
    id: "n4",
    title: "O JOCA quer pagar",
    action: { type: "payment", paymentId: "pay-1" },
    maquina: "outra",
  };
  servidorComAvisos({ notices: [pagamento], openCount: 1 } as unknown as JocaNoticesSnapshot);
  await using screen = await render(<PainelAvisos onAbrir={() => {}} />);
  await expect.element(screen.getByText("Pedido por ler")).toBeVisible();
  expect(cofre.lerPagamento).toHaveBeenCalledWith({ paymentId: "pay-1" }, "outra");
});

const publicar = {
  ...apagarFicheiros,
  id: "n5",
  title: "A chat asks to publish",
  body: "git commit …",
  incomplete: true,
  confirm: undefined,
  action: { type: "rule", requestId: "r1", threadId: "t1", actionKind: "publish" },
} as unknown as JocaNotice;

it("a push is approved only where all of it can be read", async () => {
  const inteiro = {
    ...publicar,
    id: "n6",
    title: "Whole",
    body: "git push",
    incomplete: undefined,
  };
  const tapado = { ...publicar, id: "n7", title: "Hidden", hidden: "masked" };
  servidorComAvisos({
    notices: [publicar, inteiro, tapado],
    openCount: 3,
  } as unknown as JocaNoticesSnapshot);
  await using screen = await render(<PainelAvisos onAbrir={() => {}} />);
  const cortado = screen.getByRole("listitem", { name: "A chat asks to publish" });
  await expect.element(cortado.getByRole("button", { name: "Decline" })).toBeVisible();
  expect(cortado.getByRole("button", { name: "Approve" }).query()).toBeNull();
  expect(cortado.getByRole("button", { name: "Show all" }).query()).toBeNull();
  const porMostrar = screen.getByRole("listitem", { name: "Hidden" });
  await expect.element(porMostrar.getByRole("button", { name: "Show all" })).toBeVisible();
  await expect.element(porMostrar.getByRole("button", { name: "Decline" })).toBeVisible();
  expect(porMostrar.getByRole("button", { name: "Approve" }).query()).toBeNull();
  const comTudo = screen.getByRole("listitem", { name: "Whole" });
  await expect.element(comTudo.getByText("git push")).toBeVisible();
  await comTudo.getByRole("button", { name: "Approve" }).click();
  expect(rpc.decidirAviso).toHaveBeenCalledWith(
    { id: "n6", seen: "r1", decision: "approve" },
    undefined,
  );
});

it.each([
  ["approved", "Approved"],
  ["declined", "Declined"],
  ["expired", "Expired"],
  ["seen", "No longer waiting"],
])("a request that is %s no longer needs the person", async (status, estado) => {
  servidorComAvisos({
    notices: [{ ...publicar, status }],
    openCount: 0,
  } as unknown as JocaNoticesSnapshot);
  await using screen = await render(<PainelAvisos onAbrir={() => {}} />);
  await expect.element(screen.getByText(estado, { exact: true })).toBeVisible();
  expect(screen.getByText("Needs you").query()).toBeNull();
});
