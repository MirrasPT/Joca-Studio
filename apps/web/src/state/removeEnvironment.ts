import { createRemoveEnvironmentCommand } from "@t3tools/client-runtime/state/remove-environment";

import { connectionAtomRuntime } from "../connection/runtime";
import { authEnvironment } from "./auth";
import { peerLinkEnvironment } from "./peerLinks";

export const removeEnvironmentWithAccess = createRemoveEnvironmentCommand(connectionAtomRuntime, {
  unlink: peerLinkEnvironment.unlink,
  revokeClient: authEnvironment.revokeClient,
  revokePairingLink: authEnvironment.revokePairingLink,
});
