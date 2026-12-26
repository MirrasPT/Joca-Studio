import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import { compararWebhook, itensDoJson, itensDoRss, verificarWebhook } from "./webhook.ts";

const json = {
  kind: "webhook" as const,
  url: "https://loja.pt/api/encomendas",
  format: "json" as const,
};

describe("itensDoJson", () => {
  it("follows itemsPath and idPath", () => {
    const itens = itensDoJson(
      { ...json, itemsPath: "data.orders", idPath: "order.number" },
      { data: { orders: [{ order: { number: 1042 }, total: "30 €" }] } },
    );
    assert.deepStrictEqual(
      itens?.map((item) => item.id),
      ["webhook:1042"],
    );
    assert.include(itens?.[0]?.resumo, "30 €");
  });

  it("uses `id` by default, a hash without one, and null when there is no list", () => {
    const itens = itensDoJson(json, [{ id: "a1" }, { nome: "sem id" }]);
    assert.strictEqual(itens?.[0]?.id, "webhook:a1");
    assert.match(itens?.[1]?.id ?? "", /^webhook:[0-9a-f]{16}$/);
    assert.isNull(itensDoJson({ ...json, itemsPath: "data" }, { data: { total: 1 } }));
  });
});

describe("itensDoRss", () => {
  it("reads RSS items by guid, or by link", () => {
    const itens = itensDoRss(`<rss><channel><title>Loja</title>
      <item><title><![CDATA[Encomenda #7]]></title><guid>enc-7</guid><description>2 artigos &amp; portes</description></item>
      <item><title>Sem guid</title><link>https://loja.pt/e/8</link></item>
    </channel></rss>`);
    assert.deepStrictEqual(itens, [
      { id: "webhook:enc-7", assunto: "Encomenda #7", resumo: "2 artigos & portes" },
      { id: "webhook:https://loja.pt/e/8", assunto: "Sem guid", resumo: "Sem guid" },
    ]);
  });

  it("reads Atom entries", () => {
    const itens = itensDoRss(
      `<feed><entry><id>tag:loja,9</id><title>Formulário</title><link href="https://loja.pt/f/9"/><summary>Pedido de contacto</summary></entry></feed>`,
    );
    assert.deepStrictEqual(itens, [
      { id: "webhook:tag:loja,9", assunto: "Formulário", resumo: "Pedido de contacto" },
    ]);
  });
});

describe("compararWebhook", () => {
  it("only remembers on the first run, then fires with the new items only", () => {
    const um = { id: "webhook:1", resumo: "um" };
    const dois = { id: "webhook:2", resumo: "dois" };
    const primeira = compararWebhook(null, [um]);
    assert.isFalse(primeira.fire);
    assert.isFalse(compararWebhook(primeira.state, [um]).fire);
    const depois = compararWebhook(primeira.state, [dois, um]);
    assert.isTrue(depois.fire);
    assert.deepStrictEqual(depois.itens, [dois]);
    assert.lengthOf((depois.state as { vistos: string[] }).vistos, 2);
  });
});

describe("verificarWebhook", () => {
  const correr = (
    check: Parameters<typeof verificarWebhook>[0],
    resposta: (request: { headers: Record<string, string> }) => Response,
    cofre: Record<string, string> = {},
  ) =>
    verificarWebhook(check, null).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(HttpClientResponse.fromWeb(request, resposta(request))),
            ),
          ),
          Layer.succeed(ServerSecretStore.ServerSecretStore, {
            get: (nome: string) =>
              Effect.succeed(
                cofre[nome] === undefined
                  ? Option.none()
                  : Option.some(new TextEncoder().encode(cofre[nome])),
              ),
          } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
        ),
      ),
    );

  it.effect("sends the vault secret as a Bearer token, or in the header asked for", () =>
    Effect.gen(function* () {
      const vistos: Array<Record<string, string>> = [];
      const responder = (request: { headers: Record<string, string> }) => {
        vistos.push(request.headers);
        return Response.json([{ id: 1 }]);
      };
      const cofre = { "joca-webhook-loja": "s3gredo" };
      yield* correr({ ...json, secretName: "loja" }, responder, cofre);
      yield* correr({ ...json, secretName: "loja", secretHeader: "X-Api-Key" }, responder, cofre);
      assert.strictEqual(vistos[0]?.authorization, "Bearer s3gredo");
      assert.strictEqual(vistos[1]?.["x-api-key"], "s3gredo");
    }),
  );

  it.effect("waits for the credential when the vault has no such secret", () =>
    Effect.gen(function* () {
      const resultado = yield* correr({ ...json, secretName: "joca-email" }, () =>
        Response.json([]),
      );
      assert.strictEqual(resultado.bloqueio, "missing-credential");
    }),
  );

  it.effect("refuses other schemes, bad statuses and bodies over 1 MB", () =>
    Effect.gen(function* () {
      const esquema = yield* correr({ ...json, url: "file:///etc/passwd" }, () =>
        Response.json([]),
      ).pipe(Effect.flip);
      assert.include(esquema.detalhe, "http(s)");
      const estado = yield* correr(json, () => new Response("", { status: 500 })).pipe(Effect.flip);
      assert.strictEqual(estado.detalhe, "o endereço respondeu 500");
      const grande = yield* correr(json, () => new Response("x".repeat(1_100_000))).pipe(
        Effect.flip,
      );
      assert.strictEqual(grande.detalhe, "a resposta passa de 1 MB");
      const naoJson = yield* correr(json, () => new Response("<html>")).pipe(Effect.flip);
      assert.strictEqual(naoJson.detalhe, "a resposta não é JSON");
    }),
  );
});
