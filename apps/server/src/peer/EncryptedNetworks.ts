// JOCA: PEER-REDE-CIFRADA
import * as NodeNet from "node:net";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";

/** Networks the owner declares already encrypted (a WireGuard VPN, say), one CIDR per line, in the base dir. */
export const ENCRYPTED_NETWORKS_FILE = "joca-redes-cifradas.txt";

/** Wider blocks would cover public addresses or several private networks at once: 10.0.0.0/8 is the widest private IPv4 block. */
const WIDEST_PREFIX = { ipv4: 8, ipv6: 32 } as const;

// JOCA: PEER-AUTO — a declared network must sit wholly inside one of these.
const PRIVATE_RANGES = (
  [
    ["10.0.0.0", 8, "ipv4"],
    ["172.16.0.0", 12, "ipv4"],
    ["192.168.0.0", 16, "ipv4"],
    ["100.64.0.0", 10, "ipv4"],
    ["fc00::", 7, "ipv6"],
    ["fe80::", 10, "ipv6"],
  ] as const
).map(([address, prefix, type]) => {
  const range = new NodeNet.BlockList();
  range.addSubnet(address, prefix, type);
  return { range, prefix, type };
});

/** A network lies inside a range when it is no wider and its address falls in the range. */
const isPrivateNetwork = (address: string, prefix: number, type: "ipv4" | "ipv6") =>
  PRIVATE_RANGES.some(
    (range) => range.type === type && prefix >= range.prefix && range.range.check(address, type),
  );

export interface EncryptedNetworks {
  /** Whether `host` is an IP literal inside a declared network. Hostnames never count, wherever they resolve. */
  readonly contains: (host: string) => boolean;
  readonly rejected: ReadonlyArray<{ readonly lineNumber: number; readonly reason: string }>;
}

const addNetwork = (list: NodeNet.BlockList, line: string): string | undefined => {
  const match = /^([^/\s]+)\/(\d{1,3})$/u.exec(line);
  if (match === null) return `"${line}" is not an address/prefix network`;
  const [, address = "", prefixText = ""] = match;
  const family = NodeNet.isIP(address);
  if (family === 0) return `"${address}" is not an IP address`;
  const type = family === 4 ? "ipv4" : "ipv6";
  const prefix = Number(prefixText);
  if (prefix > (family === 4 ? 32 : 128)) return `"${line}" has a prefix longer than the address`;
  if (prefix < WIDEST_PREFIX[type]) {
    return `"${line}" is wider than /${WIDEST_PREFIX[type]}, which would trust far more than one private network`;
  }
  if (!isPrivateNetwork(address, prefix, type)) {
    return `"${line}" is not wholly inside a private range (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7, fe80::/10)`;
  }
  try {
    list.addSubnet(address, prefix, type);
    return undefined;
  } catch {
    return `"${line}" is not a network this machine can read`;
  }
};

export const parseEncryptedNetworks = (text: string): EncryptedNetworks => {
  const list = new NodeNet.BlockList();
  const rejected: Array<{ lineNumber: number; reason: string }> = [];
  text.split(/\r?\n/u).forEach((raw, index) => {
    const line = raw.replace(/#.*$/u, "").trim();
    if (line === "") return;
    const reason = addNetwork(list, line);
    if (reason !== undefined) rejected.push({ lineNumber: index + 1, reason });
  });
  return {
    contains: (host) => {
      const address = host.replace(/^\[|\]$/gu, "");
      const family = NodeNet.isIP(address);
      return family !== 0 && list.check(address, family === 4 ? "ipv4" : "ipv6");
    },
    rejected,
  };
};

const none = parseEncryptedNetworks("");

/**
 * Reads the declared networks on every call, so an edit applies without a restart.
 * No file declares none; a file that cannot be read, or a line that cannot be used,
 * trusts nothing more and says so in the log.
 */
export const makeReader = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const file = path.join(baseDir, ENCRYPTED_NETWORKS_FILE);
  return Effect.fn("EncryptedNetworks.read")(function* () {
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed("")
            : Effect.logWarning(
                `${file} could not be read; no network counts as encrypted`,
                error,
              ).pipe(Effect.as("")),
      }),
    );
    if (text === "") return none;
    const networks = parseEncryptedNetworks(text);
    yield* Effect.forEach(networks.rejected, ({ lineNumber, reason }) =>
      Effect.logWarning(`${file} line ${lineNumber} ignored: ${reason}.`),
    );
    return networks;
  });
});
