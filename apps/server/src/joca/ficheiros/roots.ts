// oxlint-disable effecttsgo/node-builtin-import -- host root discovery probes OS places and drives directly
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { JocaFilePlaceId, JocaFileRootInfo } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { realpathWithFallback } from "./pathGuard.ts";

export interface DiscoveredHostRoot {
  readonly id: string;
  readonly kind: "place" | "drive";
  readonly placeId?: JocaFilePlaceId;
  readonly label: string;
  readonly realPath: string;
  readonly displayPath: string;
  readonly readOnly: boolean;
}

const PROBE_TIMEOUT = Duration.seconds(2);

const probeDirectory = (candidate: string): Effect.Effect<string | null> =>
  Effect.tryPromise({
    try: async () => {
      const stat = await NodeFSP.stat(candidate);
      if (!stat.isDirectory()) return null;
      return await realpathWithFallback(candidate);
    },
    catch: () => null,
  }).pipe(
    Effect.timeoutOption(PROBE_TIMEOUT),
    Effect.map((opt) => (Option.isSome(opt) ? opt.value : null)),
    Effect.orElseSucceed(() => null),
  );

function candidatePlacePaths(
  placeId: JocaFilePlaceId,
  homeDir: string,
  platform: NodeJS.Platform,
  oneDrive: string | undefined,
): ReadonlyArray<string> {
  const folderName =
    placeId === "desktop" ? "Desktop" : placeId === "downloads" ? "Downloads" : "Documents";
  const candidates = [NodePath.join(homeDir, folderName)];
  if (platform === "win32") {
    if (oneDrive && oneDrive.trim().length > 0) {
      candidates.push(NodePath.join(oneDrive, folderName));
    }
    candidates.push(NodePath.join(homeDir, "OneDrive", folderName));
  }
  return candidates;
}

function defaultPlaceLabel(placeId: JocaFilePlaceId): string {
  switch (placeId) {
    case "desktop":
      return "Desktop";
    case "downloads":
      return "Downloads";
    case "documents":
      return "Documents";
  }
}

const discoverPlaces = Effect.fn("JocaFicheiros.discoverPlaces")(function* (
  homeDir: string,
  platform: NodeJS.Platform,
) {
  const { OneDrive: oneDrive } = yield* HostProcess.Environment;
  const placeIds: ReadonlyArray<JocaFilePlaceId> = ["desktop", "downloads", "documents"];
  const results = yield* Effect.forEach(
    placeIds,
    Effect.fnUntraced(function* (placeId): Effect.fn.Return<DiscoveredHostRoot | null> {
      for (const candidate of candidatePlacePaths(placeId, homeDir, platform, oneDrive)) {
        const real = yield* probeDirectory(candidate);
        if (real !== null) {
          return {
            id: `place:${placeId}`,
            kind: "place" as const,
            placeId,
            label: defaultPlaceLabel(placeId),
            realPath: real,
            displayPath: real,
            readOnly: false,
          };
        }
      }
      return null;
    }),
    { concurrency: 3 },
  );
  return results.filter((entry) => entry !== null);
});

const discoverWindowsDrives = Effect.fn("JocaFicheiros.discoverWindowsDrives")(function* () {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const probed = yield* Effect.forEach(
    letters,
    Effect.fnUntraced(function* (letter): Effect.fn.Return<DiscoveredHostRoot | null> {
      const root = `${letter}:\\`;
      const real = yield* probeDirectory(root);
      if (real === null) return null;
      return {
        id: `drive:${letter}`,
        kind: "drive" as const,
        label: `${letter}:`,
        realPath: real,
        displayPath: root,
        readOnly: false,
      };
    }),
    { concurrency: 8 },
  );
  return probed.filter((entry) => entry !== null);
});

const discoverPosixVolumes = Effect.fn("JocaFicheiros.discoverPosixVolumes")(function* (
  platform: NodeJS.Platform,
) {
  const roots: Array<DiscoveredHostRoot> = [];
  const rootReal = yield* probeDirectory("/");
  if (rootReal !== null) {
    roots.push({
      id: "drive:root",
      kind: "drive",
      label: platform === "darwin" ? "Macintosh HD" : "/",
      realPath: rootReal,
      displayPath: "/",
      readOnly: false,
    });
  }
  const mountParents = platform === "darwin" ? ["/Volumes"] : ["/mnt", "/media", "/run/media"];
  for (const mountParent of mountParents) {
    const children = yield* Effect.tryPromise({
      try: () => NodeFSP.readdir(mountParent, { withFileTypes: true }),
      catch: () => [],
    }).pipe(
      Effect.timeoutOption(PROBE_TIMEOUT),
      Effect.map((opt) => (Option.isSome(opt) ? opt.value : [])),
      Effect.orElseSucceed(() => []),
    );
    for (const child of children) {
      if (!child.isDirectory() && !child.isSymbolicLink()) continue;
      if (child.name.startsWith(".")) continue;
      const mountPath = NodePath.join(mountParent, child.name);
      const real = yield* probeDirectory(mountPath);
      if (real === null || real === rootReal) continue;
      roots.push({
        id: `drive:${mountPath}`,
        kind: "drive",
        label: child.name,
        realPath: real,
        displayPath: mountPath,
        readOnly: false,
      });
    }
  }
  return roots;
});

export const discoverHostRoots = Effect.fn("JocaFicheiros.discoverHostRoots")(function* (
  homeDir: string,
  platform: NodeJS.Platform,
): Effect.fn.Return<ReadonlyArray<DiscoveredHostRoot>> {
  const [places, drives] = yield* Effect.all([
    discoverPlaces(homeDir, platform),
    platform === "win32" ? discoverWindowsDrives() : discoverPosixVolumes(platform),
  ]);
  return [...places, ...drives];
});

export function buildVirtualPlaceholderRoot(): JocaFileRootInfo {
  return {
    id: "virtual:assistants",
    kind: "virtual",
    rootRef: { kind: "virtual" },
    label: "Assistants' computer",
    displayPath: "",
    authorized: false,
    available: false,
    readOnly: true,
    unavailableReason: "Not configured yet.",
  };
}
