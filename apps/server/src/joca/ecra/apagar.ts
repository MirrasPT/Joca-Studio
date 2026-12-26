// oxlint-disable effecttsgo/node-builtin-import -- removes recording files Windows may still hold open
import * as NodeFS from "node:fs";

/**
 * Removes a file or folder now. Windows refuses while a player still has it open, so it then keeps
 * trying for a couple of minutes, without holding up or failing what asked for it.
 */
export function removeSoon(path: string): void {
  try {
    NodeFS.rmSync(path, { recursive: true, force: true });
  } catch {
    void NodeFS.promises
      .rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
      .catch(() => undefined);
  }
}
