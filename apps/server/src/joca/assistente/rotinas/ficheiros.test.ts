// JOCA: ROT
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ScheduledTaskId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../../../config.ts";
import { jocaAssistantRoot } from "../JocaAssistant.ts";
import { gravarRotina, lerRotina, listarRotinas, mudarRotina } from "./ficheiros.ts";
import type { RotinaGuardada } from "./tipos.ts";

const id = ScheduledTaskId.make("task-1");
const rotina: RotinaGuardada = {
  versao: 1,
  id,
  preset: null,
  check: { kind: "always" },
  stopWhen: null,
  maxPerHour: 6,
  confirmedAt: "2026-11-30T10:00:00.000Z",
  estado: { visto: 1 },
  disparos: [],
  totalDisparos: 0,
  parada: false,
  ultimo: null,
  bloqueio: null,
};

const comCasa = <A, E>(
  body: (
    pasta: string,
  ) => Effect.Effect<A, E, NodeServices.NodeServices | ServerConfig.ServerConfig>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-rotinas-test-" });
    return yield* body(path.join(jocaAssistantRoot(baseDir, path), "rotinas")).pipe(
      Effect.provide(ServerConfig.layerTest(baseDir, baseDir)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("keeps a routine whose id Windows cannot put in a file name", () =>
  comCasa((pasta) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const daApp = { ...rotina, id: ScheduledTaskId.make("scheduled-task:1") };
      yield* gravarRotina(daApp);
      assert.deepStrictEqual(yield* lerRotina(daApp.id), Option.some(daApp));
      assert.deepStrictEqual(yield* fileSystem.readDirectory(pasta), ["scheduled-task%3A1.json"]);
      assert.deepStrictEqual(yield* listarRotinas, [daApp]);
    }),
  ),
);

it.effect("writes through a temporary file and reads it back", () =>
  comCasa((pasta) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      yield* gravarRotina(rotina);
      assert.deepStrictEqual(yield* lerRotina(id), Option.some(rotina));
      assert.deepStrictEqual(yield* fileSystem.readDirectory(pasta), ["task-1.json"]);
      assert.deepStrictEqual(yield* listarRotinas, [rotina]);
      const mudada = yield* mudarRotina(id, (atual) => ({ ...atual, totalDisparos: 2 }));
      assert.strictEqual(Option.getOrThrow(mudada).totalDisparos, 2);
      assert.isTrue(Option.isNone(yield* mudarRotina(ScheduledTaskId.make("nada"), (r) => r)));
    }),
  ),
);

it.effect("treats an unreadable file as missing", () =>
  comCasa((pasta) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      yield* fileSystem.makeDirectory(pasta, { recursive: true });
      yield* fileSystem.writeFileString(`${pasta}/task-1.json`, "{ isto não é json");
      assert.isTrue(Option.isNone(yield* lerRotina(id)));
      assert.deepStrictEqual(yield* listarRotinas, []);
    }),
  ),
);

it.effect("keeps the previous state when the new one is over 16 KB", () =>
  comCasa(() =>
    Effect.gen(function* () {
      yield* gravarRotina(rotina);
      yield* gravarRotina({ ...rotina, estado: { grande: "x".repeat(20_000) }, totalDisparos: 3 });
      const lida = Option.getOrThrow(yield* lerRotina(id));
      assert.deepStrictEqual(lida.estado, { visto: 1 });
      assert.strictEqual(lida.totalDisparos, 3);
    }),
  ),
);
