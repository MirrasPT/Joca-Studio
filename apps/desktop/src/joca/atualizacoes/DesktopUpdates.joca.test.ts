// oxlint-disable effecttsgo/node-builtin-import -- o registo liga-se numa pasta temporária.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { afterAll } from "vite-plus/test";

import * as DesktopUpdates from "../../updates/DesktopUpdates.ts";
import { flushCallbacks, makeHarness } from "../../updates/updatesTestHarness.ts";
import { FICHEIRO_REGISTO, ligarRegistoJoca } from "./registo.ts";

const pasta = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-desktop-updates-"));
afterAll(() => NodeFS.rmSync(pasta, { recursive: true, force: true }));

/** Uma verificação que encontra a 1.2.4; devolve quantas descargas o atualizador recebeu. */
const verificar = Effect.fnUntraced(function* (platform: NodeJS.Platform = "darwin") {
  const harness = makeHarness({
    platform,
    ...(platform === "linux" ? { env: { APPIMAGE: "/opt/joca.AppImage" } } : {}),
    checkForUpdates: Effect.sync(() => harness.emit("update-available", { version: "1.2.4" })),
  });
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* updates.check("poll");
      // A descarga corre à parte da verificação: deixa-a correr.
      for (let i = 0; i < 20 && harness.downloadCount() === 0; i += 1) yield* flushCallbacks;
      return harness.downloadCount();
    }),
  ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
});

/** Abre a app na 1.2.3, 30 s depois de ter pedido a 1.2.4, com o que o ajudante do Mac registou. */
const reabrir = Effect.fnUntraced(function* (linha: string) {
  const pedida = Date.parse("2026-12-24T10:00:00");
  const harness = makeHarness({
    installRecord: JSON.stringify({
      fromVersion: "1.2.3",
      targetVersion: "1.2.4",
      startedAt: pedida,
    }),
    helperLog: `${linha}\n`,
  });
  return yield* Effect.scoped(
    Effect.gen(function* () {
      yield* TestClock.setTime(pedida + 30_000);
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      const { notAppliedVersion, notAppliedReason } = yield* updates.getState;
      return {
        notAppliedVersion,
        notAppliedReason,
        porDizer: harness.previousInstallRecord() !== undefined,
      };
    }),
  ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
});

const FALHA = "falhou v1.2.4 de=v1.2.3 atualizador: ";

describe("DesktopUpdates com o resultado do ajudante do Mac", () => {
  it.effect("diz logo, e só uma vez, que o ajudante não conseguiu copiar os dados", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* reabrir(`2026-12-24 10:00:05\t${FALHA}a cópia dos dados falhou; nada mudou`),
        {
          notAppliedVersion: "1.2.4",
          notAppliedReason: "Could not back up your data before updating; nothing was installed.",
          porDizer: false,
        },
      );
    }),
  );

  it.effect("não toma a falha de uma tentativa anterior pela desta", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* reabrir(`2026-12-24 09:00:00\t${FALHA}a cópia dos dados falhou; nada mudou`),
        { notAppliedVersion: undefined, notAppliedReason: undefined, porDizer: true },
      );
    }),
  );
});

// O registo é do módulo: primeiro desligado (como nos testes do T3), depois ligado.
describe("DesktopUpdates com o registo JOCA", () => {
  it.effect("desligado, a verificação não descarrega (comportamento do T3)", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* verificar(), 0);
    }),
  );

  it.effect("ligado, descarrega sozinho o que a verificação encontrou e regista-o", () =>
    Effect.gen(function* () {
      ligarRegistoJoca(pasta, "1.2.3");
      assert.strictEqual(yield* verificar(), 1);
      const registo = NodeFS.readFileSync(NodePath.join(pasta, FICHEIRO_REGISTO), "utf8");
      assert.include(registo, "\tinfo\tupdate available\t");
      assert.include(registo, "\tinfo\tdownloading update\t");
    }),
  );

  it.effect("no Linux, onde o registo serve a cópia dos dados, descarregar continua a pedido", () =>
    Effect.gen(function* () {
      ligarRegistoJoca(pasta, "1.2.3");
      assert.strictEqual(yield* verificar("linux"), 0);
    }),
  );
});
