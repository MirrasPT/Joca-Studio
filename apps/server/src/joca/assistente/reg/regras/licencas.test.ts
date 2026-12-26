// JOCA: REG
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { PedidoAoTravao, PedidoDeRegra } from "../tipos.ts";
import { chaveDoPedido, consumir, podar, procurar } from "./licencas.ts";

const pedido: PedidoAoTravao = {
  threadId: ThreadId.make("thread:joca"),
  superficie: "t3",
  ferramenta: "pull_request_create",
  argumentos: { title: "x", body: { a: 1, b: [2, { d: 4, c: 3 }] } },
};
const AGORA = Date.parse("2026-11-30T12:00:00.000Z");
const HORA = 60 * 60 * 1000;
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const registo = (extra: Partial<PedidoDeRegra>): PedidoDeRegra => ({
  id: "p1",
  noticeId: "n1",
  chave: chaveDoPedido(pedido),
  threadId: pedido.threadId,
  superficie: "t3",
  ferramenta: pedido.ferramenta,
  tipo: "publish",
  descricao: "pull_request_create",
  estado: "aberto",
  criadoEm: iso(AGORA - HORA),
  expiraEm: iso(AGORA + HORA),
  ...extra,
});

describe("chaveDoPedido", () => {
  it("ignores key order and tells different calls apart", () => {
    const reordenado = {
      ...pedido,
      argumentos: { body: { b: [2, { c: 3, d: 4 }], a: 1 }, title: "x" },
    };
    assert.strictEqual(chaveDoPedido(pedido), chaveDoPedido(reordenado));
    assert.notStrictEqual(
      chaveDoPedido(pedido),
      chaveDoPedido({ ...pedido, argumentos: { title: "y" } }),
    );
    assert.notStrictEqual(
      chaveDoPedido(pedido),
      chaveDoPedido({ ...pedido, superficie: "claude" }),
    );
    assert.match(chaveDoPedido(pedido), /^[0-9a-f]{64}$/);
  });

  it("keys a Claude terminal call by its command alone", () => {
    const bash = (argumentos: unknown): PedidoAoTravao => ({
      ...pedido,
      superficie: "claude",
      ferramenta: "Bash",
      argumentos,
    });
    assert.strictEqual(
      chaveDoPedido(bash({ command: "git push", description: "Push" })),
      chaveDoPedido(bash({ command: "git push", description: "Envia as alterações" })),
    );
    assert.notStrictEqual(
      chaveDoPedido(bash({ command: "git push" })),
      chaveDoPedido(bash({ command: "git push --force" })),
    );
    // A «sim» to a sandboxed call is not one to run it outside.
    assert.notStrictEqual(
      chaveDoPedido(bash({ command: "npm publish" })),
      chaveDoPedido(bash({ command: "npm publish", dangerouslyDisableSandbox: true })),
    );
  });
});

describe("licences", () => {
  it("finds the approved licence first and uses it once", () => {
    const pedidos = [registo({ id: "a" }), registo({ id: "b", estado: "aprovado" })];
    assert.strictEqual(procurar(pedidos, chaveDoPedido(pedido), AGORA)?.id, "b");
    const usados = consumir(pedidos, "b");
    assert.strictEqual(procurar(usados, chaveDoPedido(pedido), AGORA)?.id, "a");
  });

  it("never finds a declined, used or expired one", () => {
    const pedidos = [
      registo({ id: "r", estado: "recusado" }),
      registo({ id: "u", estado: "usado" }),
      registo({ id: "v", estado: "aprovado", expiraEm: iso(AGORA - 1) }),
    ];
    assert.isUndefined(procurar(pedidos, chaveDoPedido(pedido), AGORA));
  });

  it("expires open ones past their time and drops closed ones a day later", () => {
    const vencido = registo({ id: "v", expiraEm: iso(AGORA - 1) });
    const velho = registo({
      id: "o",
      estado: "usado",
      expiraEm: iso(AGORA - 25 * HORA),
    });
    const { pedidos, expirados } = podar([vencido, velho, registo({ id: "x" })], AGORA);
    assert.deepStrictEqual(
      expirados.map((p) => p.id),
      ["v"],
    );
    assert.deepStrictEqual(
      pedidos.map((p) => [p.id, p.estado]),
      [
        ["v", "expirou"],
        ["x", "aberto"],
      ],
    );
  });
});
