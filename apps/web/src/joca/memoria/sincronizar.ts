import {
  connectedMachines,
  createConnectedMachinesAtom,
  JOCA_MEMORY_SYNC_EVERY_MS,
  JocaMemoryCopies,
} from "@t3tools/client-runtime/state/joca-memoria";
import { createMemorySync } from "@t3tools/client-runtime/state/joca-memoria-sync";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { environmentCatalog } from "../../connection/catalog";
import { getLocalStorageItem, setLocalStorageItem } from "../../hooks/useLocalStorage";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { memoryCommands } from "./comandos";

const STORAGE_KEY = "joca:memory-copies:v1";
const machinesAtom = createConnectedMachinesAtom(environmentCatalog);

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
      return getLocalStorageItem(STORAGE_KEY, JocaMemoryCopies) ?? {};
    } catch {
      return {};
    }
  },
  save: async (copies) => setLocalStorageItem(STORAGE_KEY, copies, JocaMemoryCopies),
  later: (run, ms) => void setTimeout(run, ms),
  onError: (error) => console.error("[joca] memories did not sync", error),
});

export function startMemorySync(): () => void {
  const run = () => void memorySync.run();
  const stop = appAtomRegistry.subscribe(machinesAtom, run);
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") run();
  }, JOCA_MEMORY_SYNC_EVERY_MS);
  run();
  return () => {
    clearInterval(timer);
    stop();
  };
}
