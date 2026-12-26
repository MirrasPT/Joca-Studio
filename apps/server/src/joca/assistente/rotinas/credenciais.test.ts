// JOCA: ROT
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import {
  apagarCredencial,
  guardarCredencial,
  presencas,
  validarCredencial,
} from "./credenciais.ts";

const CHAVE = "sk-TESTE-123";

const cofre = () => {
  const mapa = new Map<string, Uint8Array>();
  return {
    mapa,
    layer: Layer.mock(ServerSecretStore.ServerSecretStore)({
      get: (nome) => Effect.succeed(Option.fromNullishOr(mapa.get(nome))),
      set: (nome, valor) => Effect.sync(() => void mapa.set(nome, valor)),
      remove: (nome) => Effect.sync(() => void mapa.delete(nome)),
    }),
  };
};

describe("validarCredencial", () => {
  it("refuses bad shapes without quoting the value", () => {
    const casos = [
      validarCredencial("openai", `${CHAVE} ${CHAVE}`),
      validarCredencial("email", CHAVE),
      validarCredencial("email", CHAVE, { user: "não é email" }),
      validarCredencial("calendar", `http://${CHAVE}.test/basic.ics`),
      validarCredencial("calendar", CHAVE),
      validarCredencial("firebase", CHAVE),
      validarCredencial("firebase", JSON.stringify({ project_id: CHAVE })),
      validarCredencial("jev", "   "),
    ];
    for (const caso of casos) {
      expect(Result.isFailure(caso)).toBe(true);
      if (Result.isFailure(caso)) {
        expect(caso.failure.message).not.toContain(CHAVE);
        expect(caso.failure.reason).toBe("invalid");
      }
    }
  });

  it("stores email as JSON without the spaces of the app password", () => {
    const email = validarCredencial("email", "abcd efgh ijkl mnop", { user: "dono@exemplo.test" });
    expect(Result.isSuccess(email) && JSON.parse(email.success)).toEqual({
      user: "dono@exemplo.test",
      appPassword: "abcdefghijklmnop",
      host: "imap.gmail.com",
    });
    expect(
      Result.isSuccess(validarCredencial("calendar", "https://calendar.test/x/basic.ics")),
    ).toBe(true);
  });
});

it.effect("saves, reports presence as booleans and forgets", () => {
  const { mapa, layer } = cofre();
  return Effect.gen(function* () {
    yield* guardarCredencial("openai", CHAVE);
    const presentes = yield* presencas;
    expect(presentes).toEqual({
      jev: false,
      openai: true,
      gemini: false,
      email: false,
      calendar: false,
      firebase: false,
    });
    expect(JSON.stringify(presentes)).not.toContain(CHAVE);
    expect(mapa.has("joca-decisao-openai")).toBe(true);
    yield* apagarCredencial("openai");
    expect((yield* presencas).openai).toBe(false);
    const erro = yield* guardarCredencial("calendar", `ftp://${CHAVE}`).pipe(Effect.flip);
    expect(erro.message).not.toContain(CHAVE);
  }).pipe(Effect.provide(layer));
});
