// oxlint-disable effecttsgo/node-builtin-import -- A junction needs no symlink rights on Windows.
import * as NodeFSP from "node:fs/promises";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { removeConnectSecrets } from "./connectLeftovers.ts";

const layer = ServerSecretStore.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-connect-leftovers-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layer)("connectLeftovers", (it) => {
  it.effect("removes what T3 Connect stored and keeps every other secret", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { secretsDir } = yield* ServerConfig.ServerConfig;
      const hash = "a".repeat(64);
      const gone = [
        "cloud-cli-oauth-token",
        "cloud-link-ed25519-key-pair",
        "cloud-relay-environment-credential",
        `cloud-mint-jti-${hash}`,
        `cloud-health-nonce-${hash}`,
      ];
      const kept = [
        "environment-uptime",
        "server-signing-key",
        "cloud-added-by-a-later-feature",
        "cloud-mint-jti-not-a-marker",
      ];
      for (const name of [...gone, ...kept]) {
        yield* fileSystem.writeFileString(path.join(secretsDir, `${name}.bin`), "x");
      }
      const folder = "cloud-relay-url.bin";
      yield* fileSystem.makeDirectory(path.join(secretsDir, folder));
      // A junction: Windows refuses other links without extra rights, and elsewhere it is a symlink.
      yield* Effect.promise(() =>
        NodeFSP.symlink(
          path.join(secretsDir, folder),
          path.join(secretsDir, "cloud-relay-issuer.bin"),
          "junction",
        ),
      );

      yield* removeConnectSecrets();

      expect((yield* fileSystem.readDirectory(secretsDir)).toSorted()).toEqual(
        [folder, ...kept.map((name) => `${name}.bin`)].toSorted(),
      );
    }),
  );
});
