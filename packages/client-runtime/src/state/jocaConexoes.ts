import type { JocaConnectionsSnapshot } from "@t3tools/contracts";

/** The services that can take seconds to say who is signed in. */
export type SlowConnection = "google" | "github";
export const SLOW_CONNECTIONS: ReadonlyArray<SlowConnection> = ["google", "github"];

/** Only what that service answered; the rest of the page stays as it is. */
export function withConnectionPart(
  shown: JocaConnectionsSnapshot,
  part: SlowConnection,
  read: JocaConnectionsSnapshot,
): JocaConnectionsSnapshot {
  if (part === "google") return { ...shown, googleAccounts: read.googleAccounts };
  return {
    ...shown,
    clis: shown.clis.map((cli) =>
      cli.id === "gh" ? (read.clis.find(({ id }) => id === "gh") ?? cli) : cli,
    ),
  };
}
