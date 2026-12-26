// Joca Studio — what the web app reads and asks of the assistants' computer.
import {
  createJocaVirtualAtoms,
  createJocaVirtualCommands,
} from "@t3tools/client-runtime/state/joca-virtual";

import { connectionAtomRuntime } from "../../connection/runtime";

export const virtualAtoms = createJocaVirtualAtoms(connectionAtomRuntime);
export const virtualComandos = createJocaVirtualCommands(connectionAtomRuntime);

/** Opening a screen may have to turn the computer on first. */
export const PRAZO_DO_ECRA_MS = 4 * 60_000;
