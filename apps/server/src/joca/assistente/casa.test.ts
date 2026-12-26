// JOCA: MOVEL-JOCA
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import { JOCA_COFRE_DIR } from "../cofre/tipos.ts";
import { jocaViveNoutraMaquina } from "./casa.ts";

const comMaquina = (conteudo: string | null, casa: string | null = null) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-casa-test-" });
    return yield* Effect.gen(function* () {
      if (conteudo !== null) {
        const pasta = path.join((yield* ServerConfig.ServerConfig).stateDir, JOCA_COFRE_DIR);
        yield* fileSystem.makeDirectory(pasta, { recursive: true });
        yield* fileSystem.writeFileString(path.join(pasta, "maquina.json"), conteudo);
      }
      if (casa !== null) {
        const pasta = path.join((yield* ServerConfig.ServerConfig).stateDir, JOCA_COFRE_DIR);
        yield* fileSystem.makeDirectory(pasta, { recursive: true });
        yield* fileSystem.writeFileString(path.join(pasta, "casa.json"), casa);
      }
      return yield* jocaViveNoutraMaquina;
    }).pipe(Effect.provide(ServerConfig.layerTest(baseDir, baseDir)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("lives here without a vault machine file", () =>
  Effect.gen(function* () {
    assert.isFalse(yield* comMaquina(null));
  }),
);

it.effect("lives on the machine the vault file points to", () =>
  Effect.gen(function* () {
    assert.isTrue(yield* comMaquina(JSON.stringify({ versao: 1, host: "env-a" })));
    assert.isFalse(yield* comMaquina(JSON.stringify({ versao: 1, host: null })));
  }),
);

it.effect("lives here when the vault machine file is broken", () =>
  Effect.gen(function* () {
    assert.isFalse(yield* comMaquina("{ not json"));
  }),
);

// JOCA: JOCA-CASA
it.effect("lives where its home file points, wherever the vault is", () =>
  Effect.gen(function* () {
    const aqui = JSON.stringify({ versao: 1, host: null });
    const fora = JSON.stringify({ versao: 1, host: "env-vps" });
    assert.isTrue(yield* comMaquina(aqui, fora));
    assert.isFalse(yield* comMaquina(JSON.stringify({ versao: 1, host: "env-a" }), aqui));
    assert.isTrue(yield* comMaquina(null, fora));
  }),
);
