// JOCA: JOCA-CHEFE
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { MudancaNaVigia } from "../rotinas/verificacoes/trabalhadores.ts";
import { avisoDoResumo, avisoSemResumo, podeResumir, textoDasNovidades } from "./resumo.ts";
import type { PedidoDeResumo, Trabalhador } from "./tipos.ts";

const AGORA = Date.parse("2026-12-01T10:00:00Z");
const mac = EnvironmentId.make("environment-mac");

const trabalhador = (extra: Partial<Trabalhador> = {}): Trabalhador => ({
  chave: "local:thread:loja",
  environmentId: null,
  maquina: null,
  threadId: ThreadId.make("thread:loja"),
  projectId: ProjectId.make("project:loja"),
  titulo: "Checkout",
  tarefa: "Corrige o botão de pagar",
  modelo: null,
  jocaThreadId: ThreadId.make("thread:joca"),
  lancadoEm: "2026-12-01T09:00:00.000Z",
  atualizadoEm: "2026-12-01T09:00:00.000Z",
  resumos: [],
  ...extra,
});

const mudanca = (tipo: MudancaNaVigia["tipo"], minutos = 0): MudancaNaVigia => ({
  tipo,
  repetido: false,
  minutos,
  fio: {
    environmentId: null,
    maquina: null,
    threadId: ThreadId.make("thread:loja"),
    projectId: ProjectId.make("project:loja"),
    titulo: "Checkout (lido)",
    status: "completed",
    runId: "run-1",
    pedido: null,
    classeDoErro: null,
    paragemPedida: false,
    atualizadoEm: AGORA,
  },
});

describe("textoDasNovidades", () => {
  const uma = (t: Trabalhador, m: MudancaNaVigia, projeto: string | null) =>
    textoDasNovidades([{ t, mudanca: m, projeto }]);

  it("writes the exact request for a worker on this machine", () => {
    expect(uma(trabalhador(), mudanca("acabou"), "Loja")).toBe(
      [
        "[Joca Studio] O trabalhador «Checkout» (Loja · esta máquina) acabou. Tarefa: «Corrige o botão de pagar».",
        "Lê o resultado com `t3_thread_read` (threadId: thread:loja), confirma se ficou feito e resume ao dono em 2-3 linhas o que ficou feito e se ficou algo por decidir. Não lances trabalho novo nem mandes continuar sem o dono pedir.",
      ].join("\n"),
    );
  });

  it("names the other machine, its environment and the stop", () => {
    const texto = uma(
      trabalhador({ environmentId: mac, maquina: "Mac" }),
      mudanca("parado", 31),
      null,
    );
    expect(texto).toContain("(projeto desconhecido · Mac) não avança há 31 min.");
    expect(texto).toContain("(threadId: thread:loja, environmentId: environment-mac)");
  });

  it("asks for the cause of an error and brings a doubt to the owner", () => {
    const erro = uma(trabalhador(), mudanca("erro"), "Loja");
    expect(erro).toContain("parou com um erro.");
    expect(erro).toContain("causa do erro em 2 linhas e pergunta se quer tentar de novo");
    const duvida = uma(trabalhador(), mudanca("espera"), "Loja");
    expect(duvida).toContain("parou com uma dúvida ou pedido para o dono.");
    expect(duvida).toContain("`joca_worker_manage` (action: answer)");
  });

  it("puts several workers in one numbered message", () => {
    const texto = textoDasNovidades([
      { t: trabalhador(), mudanca: mudanca("acabou"), projeto: "Loja" },
      { t: trabalhador({ titulo: "Blog" }), mudanca: mudanca("espera"), projeto: "Site" },
    ]);
    const linhas = texto.split("\n");
    expect(linhas).toHaveLength(3);
    expect(linhas[0]).toContain("2 trabalhadores têm novidades");
    expect(linhas[1]).toMatch(/^1\. O trabalhador «Checkout» \(Loja/);
    expect(linhas[2]).toMatch(/^2\. O trabalhador «Blog» \(Site/);
  });
});

describe("podeResumir", () => {
  const horas = (n: number) => DateTime.formatIso(DateTime.makeUnsafe(AGORA - n * 3_600_000));

  it("allows 3 summaries per worker in 24 hours and 10 per hour in all", () => {
    expect(podeResumir(trabalhador(), 0, AGORA)).toBe(true);
    expect(podeResumir(trabalhador({ resumos: [horas(1), horas(2)] }), 0, AGORA)).toBe(true);
    expect(podeResumir(trabalhador({ resumos: [horas(1), horas(2), horas(3)] }), 0, AGORA)).toBe(
      false,
    );
    expect(podeResumir(trabalhador({ resumos: [horas(25), horas(26), horas(27)] }), 0, AGORA)).toBe(
      true,
    );
    expect(podeResumir(trabalhador(), 10, AGORA)).toBe(false);
  });
});

describe("the owner's notices", () => {
  const pedido: PedidoDeResumo = {
    messageId: "joca-chefe:resumo:1",
    chave: "local:thread:loja",
    titulo: "Checkout",
    environmentId: null,
    threadId: ThreadId.make("thread:loja"),
    enviadoEm: "2026-12-01T10:00:00.000Z",
  };

  it("turns JOCA's answer into a done notice on the worker", () => {
    expect(avisoDoResumo([pedido], "Ficou feito.")).toEqual({
      kind: "done",
      urgent: false,
      source: { type: "workers" },
      title: "Resumo: «Checkout»",
      body: "Ficou feito.",
      target: { environmentId: null, threadId: "thread:loja" },
    });
    expect(avisoDoResumo([pedido], "x".repeat(2000)).body.length).toBe(1200);
    expect(avisoDoResumo([pedido, { ...pedido, titulo: "Blog" }], "Feito.").title).toBe(
      "Resumo: «Checkout» e mais 1",
    );
  });

  it("says when JOCA did not summarise", () => {
    expect(avisoSemResumo(pedido)).toMatchObject({
      title: "Acabou: «Checkout»",
      body: "O assistente não resumiu este trabalho; abre-o para ver o resultado.",
    });
  });
});
