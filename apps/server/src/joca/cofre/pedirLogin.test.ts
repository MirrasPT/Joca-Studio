import { assert, it } from "@effect/vitest";
import { PreviewTabId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import {
  definirTravaoDasRegras,
  type TravaoDasRegras,
} from "../assistente/reg/regras/travaoRegisto.ts";
import { definirExecutorDoCofre } from "./ligacoes.ts";
import { askToFillLogin } from "./pedirLogin.ts";

it.effect("no login is filled in while nobody can say who allowed it", () =>
  Effect.gen(function* () {
    const { refused } = yield* askToFillLogin({
      threadId: ThreadId.make("fio"),
      tabId: PreviewTabId.make("tab_1"),
      url: "https://exemplo.pt/entrar",
      username: "rui",
    });
    assert.isNotNull(refused);
  }),
);

it.effect("the card gets the site of the tab and the account of the vault", () =>
  Effect.gen(function* () {
    const pedidos: Array<PedidoAoTravao> = [];
    let contas = ["rui"];
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        definirTravaoDasRegras({
          decidir: async (pedido: PedidoAoTravao) => {
            pedidos.push(pedido);
            return { _tag: "Bloquear", motivo: "espera" };
          },
        } as unknown as TravaoDasRegras);
        definirExecutorDoCofre(async () => ({
          ok: true,
          valor: { contas: contas.map((username, id) => ({ id: String(id), username })) },
        }));
      }),
      () =>
        Effect.sync(() => {
          definirTravaoDasRegras(undefined);
          definirExecutorDoCofre(undefined);
        }),
    );
    const pedir = (username?: string) =>
      askToFillLogin({
        threadId: ThreadId.make("fio"),
        tabId: PreviewTabId.make("tab_1"),
        url: "https://exemplo.pt/entrar?volta=1",
        username,
      });
    assert.deepEqual(yield* pedir(), { refused: "espera", username: "rui" });
    assert.deepEqual(pedidos.at(-1)?.argumentos, {
      site: "https://exemplo.pt",
      tabId: "tab_1",
      username: "rui",
    });
    // An account the vault does not have is never put on a card.
    assert.include((yield* pedir("inventada")).refused, "no saved login");
    assert.lengthOf(pedidos, 1);
    contas = ["rui", "ana"];
    yield* pedir();
    assert.notProperty(pedidos.at(-1)?.argumentos, "username");
  }).pipe(Effect.scoped),
);
