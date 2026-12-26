import { assert, it } from "@effect/vitest";
import { type JocaNotice, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { fazerEspera } from "./espera.ts";
import type { CasaAgora } from "./tipos.ts";

const CHAT = ThreadId.make("chat-1");
const DESLIGADA: CasaAgora = { estado: "desligada", nome: "Escritório" };

/** `reiniciar` builds the service again over the same notices, as a restart of the app does. */
const montar = () => {
  const mundo = {
    casa: DESLIGADA as CasaAgora,
    avisos: [] as Array<JocaNotice>,
    // By command, as the server's receipts do: the same one twice is one message.
    mensagens: new Map<string, string>(),
    shell: { projectId: "p", archivedAt: null, deletedAt: null } as Record<string, unknown> | null,
    fechoFalha: false,
    tudoParado: false,
  };
  const reiniciar = () =>
    fazerEspera(
      { casa: Effect.sync(() => mundo.casa) },
      {
        todos: Effect.sync(() => mundo.avisos),
        obter: (id) => Effect.sync(() => mundo.avisos.find((aviso) => aviso.id === id)!),
        criar: ({ chave, ...novo }) =>
          Effect.sync(() => {
            const aberto = mundo.avisos.find((a) => a.id === chave && a.status === "open");
            if (aberto !== undefined) return aberto;
            const aviso = {
              ...novo,
              id: chave!,
              status: "open",
              quiet: false,
              createdAt: "2026-12-23T10:00:00.000Z",
            } as JocaNotice;
            mundo.avisos = [aviso, ...mundo.avisos.filter((a) => a.id !== chave)];
            return aviso;
          }),
        atualizar: (id, mudar) =>
          Effect.suspend(() => {
            if (mundo.fechoFalha) return Effect.die("the app went down");
            mundo.avisos = mundo.avisos.map((aviso) => (aviso.id === id ? mudar(aviso) : aviso));
            return Effect.succeed(mundo.avisos.find((aviso) => aviso.id === id)!);
          }),
      },
      {
        getThreadShell: () => Effect.sync(() => mundo.shell as never),
        sendToThread: (input) =>
          Effect.sync(() => {
            mundo.mensagens.set(input.commandId, input.text);
            return {} as never;
          }),
      },
      Effect.sync(() => mundo.tudoParado),
    );
  return { mundo, reiniciar };
};

it.effect("waits, says which machine, and goes on once when it is back, restarts included", () =>
  Effect.gen(function* () {
    const { mundo, reiniciar } = montar();
    const espera = reiniciar();
    assert.include((yield* espera.esperar(CHAT))!, "Escritório");
    // Asking again while it waits is the same wait.
    yield* espera.esperar(CHAT);
    assert.lengthOf(mundo.avisos, 1);
    assert.include(mundo.avisos[0]!.body, "Escritório");
    yield* espera.varrer;
    assert.strictEqual(mundo.mensagens.size, 0);

    mundo.casa = { estado: "pronta" };
    mundo.tudoParado = true;
    yield* espera.varrer;
    assert.strictEqual(mundo.mensagens.size, 0);
    mundo.tudoParado = false;
    // It goes down after the message left and before the wait was closed.
    mundo.fechoFalha = true;
    yield* espera.varrer;
    assert.strictEqual(mundo.mensagens.size, 1);
    mundo.fechoFalha = false;
    const depois = reiniciar();
    yield* depois.varrer;
    yield* depois.varrer;
    assert.strictEqual(mundo.mensagens.size, 1);
    assert.strictEqual(mundo.avisos[0]!.status, "seen");

    // Off again later: a new wait, and a new message.
    mundo.casa = DESLIGADA;
    yield* depois.esperar(CHAT);
    mundo.avisos = [{ ...mundo.avisos[0]!, createdAt: "2026-12-23T11:00:00.000Z" }];
    mundo.casa = { estado: "pronta" };
    yield* depois.varrer;
    assert.strictEqual(mundo.mensagens.size, 2);
  }),
);

it.effect.each([
  { fim: "the owner stops the wait", status: "declined", shell: {}, parado: true },
  { fim: "«Stop» in the chat", status: "declined", shell: { latestRunStopRequested: true } },
  { fim: "the chat is archived", status: "expired", shell: { archivedAt: "agora" } },
  { fim: "the chat is deleted", status: "expired", shell: null },
] as const)("$fim: nothing goes on by itself", ({ status, shell, ...caso }) =>
  Effect.gen(function* () {
    const { mundo, reiniciar } = montar();
    const espera = reiniciar();
    yield* espera.esperar(CHAT);
    if ("parado" in caso) mundo.avisos = [{ ...mundo.avisos[0]!, status: "declined" }];
    mundo.shell = shell === null ? null : { ...mundo.shell, ...shell };
    // Still off: a chat that is gone does not keep a notice open until the machine is back.
    yield* espera.varrer;
    assert.strictEqual(mundo.avisos[0]!.status, status);
    mundo.casa = { estado: "pronta" };
    yield* espera.varrer;
    assert.strictEqual(mundo.mensagens.size, 0);
  }),
);

it.effect("does not wait for a machine that answers, nor for one no longer linked", () =>
  Effect.gen(function* () {
    const { mundo, reiniciar } = montar();
    const espera = reiniciar();
    for (const casa of [
      { estado: "pronta" },
      { estado: "fechada" },
      { estado: "solta", nome: "Escritório" },
    ] as const) {
      mundo.casa = casa;
      assert.isNull(yield* espera.esperar(CHAT));
    }
    assert.lengthOf(mundo.avisos, 0);
  }),
);
