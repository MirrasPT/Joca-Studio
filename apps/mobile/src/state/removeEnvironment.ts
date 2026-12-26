import { createAuthEnvironmentAtoms } from "@t3tools/client-runtime/state/auth";
import { createRemoveEnvironmentCommand } from "@t3tools/client-runtime/state/remove-environment";

import { connectionAtomRuntime } from "../connection/runtime";
import { peerLinkEnvironment } from "./peerLinks";

const authEnvironment = createAuthEnvironmentAtoms(connectionAtomRuntime);

export const removeEnvironmentWithAccess = createRemoveEnvironmentCommand(connectionAtomRuntime, {
  unlink: peerLinkEnvironment.unlink,
  revokeClient: authEnvironment.revokeClient,
  revokePairingLink: authEnvironment.revokePairingLink,
});
