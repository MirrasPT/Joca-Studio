import {
  connectedMachines,
  createConnectedMachinesAtom,
  JOCA_MEMORY_SYNC_EVERY_MS,
  JocaMemoryCopies,
} from "@t3tools/client-runtime/state/joca-memoria";
import { createMemorySync } from "@t3tools/client-runtime/state/joca-memoria-sync";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { File, Paths } from "expo-file-system";
import { AppState } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { memoryCommands } from "./comandos";

const machinesAtom = createConnectedMachinesAtom(environmentCatalog);
const Kept = Schema.fromJsonString(JocaMemoryCopies);
const decode = Schema.decodeUnknownOption(Kept);
const encode = Schema.encodeSync(Kept);
const file = () => new File(Paths.document, "joca-memory-copies.json");

export const memorySync = createMemorySync({
  machines: () => connectedMachines(appAtomRegistry.get(machinesAtom)),
  read: async (environmentId, input) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      memoryCommands.syncRead,
      { environmentId, input },
      { reportFailure: false },
    );
    return result._tag === "Success" ? result.value : null;
  },
  write: async (environmentId, copies) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      memoryCommands.syncWrite,
      { environmentId, input: { copies } },
      { reportFailure: false },
    );
    return result._tag === "Success" ? result.value.refused : null;
  },
  load: () => {
    try {
      const kept = file();
      return kept.exists ? Option.getOrElse(decode(kept.textSync()), () => ({})) : {};
    } catch {
      return {};
    }
  },
  save: async (copies) => {
    await file().write(encode(copies));
  },
  later: (run, ms) => void setTimeout(run, ms),
  onError: (error) => console.warn("[joca] memories did not sync", error),
});

export function startMemorySync(): () => void {
  const run = () => void memorySync.run();
  const stop = appAtomRegistry.subscribe(machinesAtom, run);
  const timer = setInterval(() => {
    if (AppState.currentState === "active") run();
  }, JOCA_MEMORY_SYNC_EVERY_MS);
  run();
  return () => {
    clearInterval(timer);
    stop();
  };
}
