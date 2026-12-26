// Joca Studio — depois de repor uma cópia, a base ainda diz onde as pastas estavam na máquina de onde
// veio. Muda-os pelos comandos normais, como `dataDirRepair.ts`, e só larga o pedido quando todos entraram.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import { moverCaminhos } from "../dataDirRepair.ts";
import { decodeMudanca, MUDAR_CAMINHOS, relativoA } from "./assistentes.ts";

export const mudarCaminhosRepostos = Effect.gen(function* () {
  const { baseDir, stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pedido = path.join(stateDir, "joca-copias", MUDAR_CAMINHOS);
  if (!(yield* fileSystem.exists(pedido))) return;
  const { id, origem, secretarias } = yield* fileSystem
    .readFileString(pedido)
    .pipe(Effect.map(decodeMudanca));
  const moved = (value: string) => {
    for (const { de, para } of secretarias) {
      if (value === de) return para === value ? undefined : para;
    }
    const dentro = relativoA(origem, value);
    if (dentro === null) return undefined;
    const novo = path.join(baseDir, ...dentro.split("/"));
    return novo === value ? undefined : novo;
  };
  // A chat without a project keeps working in an empty folder: its files are not in a copy.
  // The commands of this restore only: a copy taken after an earlier one carries its receipts.
  const { failed } = yield* moverCaminhos(moved, `joca-copias:${id}`, (folder) =>
    fileSystem.makeDirectory(folder, { recursive: true }),
  );
  if (failed === 0) yield* fileSystem.remove(pedido);
}).pipe(Effect.withSpan("JocaCopias.mudarCaminhosRepostos"));
