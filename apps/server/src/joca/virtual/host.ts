// Joca Studio — where the assistants' computer lives on each system, and how to reach inside it.
// Windows: an app-owned WSL2 distribution. Linux: the same Alpine, unpacked and entered with bwrap.
// macOS: the same through a Lima VM, NOT VERIFIED (written without a Mac).
import {
  JocaVirtualError,
  type JocaVirtualMissing,
  type JocaVirtualShare,
} from "@t3tools/contracts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Checksum of the pinned base image.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ProcessRunner from "../../processRunner.ts";

const ALPINE = "https://dl-cdn.alpinelinux.org/alpine/v3.25/releases";

/** Official Alpine 3.25.1, with the checksums published next to each file. */
const ROOTFS = {
  x64: {
    url: `${ALPINE}/x86_64/alpine-minirootfs-3.25.1-x86_64.tar.gz`,
    sha256: "b1382140c8e6c1b83d2aa7a1e2f1ea96d049110e9e75f79ea64af63ec0fa5a53",
  },
  arm64: {
    url: `${ALPINE}/aarch64/alpine-minirootfs-3.25.1-aarch64.tar.gz`,
    sha256: "ec3045bc27d4fdb0a6f4405f7f8a71058477832225c03f853f062e949d442964",
  },
} as const;

/** NOT VERIFIED: the cloud-init images Lima boots, with their published sha512. */
const LIMA_CONFIG = `vmType: vz
images:
  - location: "${ALPINE}/cloud/alpine-3.25.1-aarch64-cloudinit-r0.qcow2"
    arch: aarch64
    digest: "sha512:159a1f9902105e22e678798c7a5ab841c20373db275d5465ad7d9cef5b051673ade25f374c1a1c63ce7d75dd1f9e09b4b58158df9ad6a2a2582daa50ec48c8f1"
  - location: "${ALPINE}/cloud/alpine-3.25.1-x86_64-cloudinit-r0.qcow2"
    arch: x86_64
    digest: "sha512:4d63904efaf98fa2ac46b15a5ba5260e961e8638c328705ff410aa7246211d4c68c91b736d2a442b562cf3521ea7428b107a08d97b7de60db2610db8fd5bf641"
mounts: []
containerd:
  system: false
  user: false
memory: 4GiB
cpus: 2
`;

// The packages `prepare.sh` adds on top of the base, measured on 2026-12-23.
const PACKAGES_DOWNLOAD_BYTES = 394_700_000;
const INSTALLED_BYTES = 1_000_000_000;
const WSL_ENV = { WSL_UTF8: "1" };

export interface ComputerHost {
  /** What this machine lacks, or null. */
  readonly missing: Effect.Effect<JocaVirtualMissing | null>;
  readonly downloadBytes: number;
  readonly installedBytes: number;
  readonly exists: Effect.Effect<boolean>;
  /** Downloads the pinned image and makes an empty computer from it. */
  readonly create: Effect.Effect<void, JocaVirtualError>;
  /** What must hold before anything runs inside. Safe to repeat. */
  readonly secure: Effect.Effect<void, JocaVirtualError>;
  /** How to run `argv` inside, as the computer's root. */
  readonly inside: (
    argv: ReadonlyArray<string>,
    shares?: ReadonlyArray<JocaVirtualShare>,
  ) => { readonly command: string; readonly args: ReadonlyArray<string> };
  /** The shares as the supervisor takes them; only WSL mounts them from inside. */
  readonly mounts: (
    shares: ReadonlyArray<JocaVirtualShare>,
  ) => ReadonlyArray<{ name: string; writable: boolean; source?: string }>;
  /** False where folders cannot be shared yet. */
  readonly shares: boolean;
  readonly boot: Effect.Effect<void, JocaVirtualError>;
  readonly halt: Effect.Effect<void>;
  readonly remove: Effect.Effect<void, JocaVirtualError>;
  /** Null when it cannot be measured cheaply. */
  readonly diskBytes: Effect.Effect<number | null>;
}

export const failed = (detail: string) => new JocaVirtualError({ reason: "failed", detail });

/** The last lines of what a command said, for whoever reads the log. */
export const tail = (text: string) => text.trim().split("\n").slice(-4).join(" ").slice(-600);

export interface HostOptions {
  readonly platform: NodeJS.Platform;
  readonly arch: NodeJS.Architecture;
  /** The app's folder for this computer. */
  readonly directory: string;
  /** The WSL distribution or Lima instance. Nothing else is ever touched. */
  readonly name: string;
}

export const make = Effect.fn("JocaVirtual.host")(function* (options: HostOptions) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const { directory, name, platform } = options;
  const arch = options.arch === "x64" || options.arch === "arm64" ? options.arch : null;
  // What is downloaded in total: a base image, then the browser and its packages.
  const base = arch === "arm64" ? 4_048_131 : 3_722_961;

  const run = (
    command: string,
    args: ReadonlyArray<string>,
    input: Partial<ProcessRunner.ProcessRunInput> = {},
  ) =>
    runner
      .run({
        command,
        args,
        timeout: "10 minutes",
        outputMode: "truncate",
        ...(command === "wsl.exe" ? { env: WSL_ENV } : {}),
        ...input,
      })
      .pipe(Effect.mapError((error) => failed(error.message)));

  /** Runs it and fails with what it said when it does not succeed. */
  const must = (command: string, args: ReadonlyArray<string>) =>
    run(command, args).pipe(
      Effect.flatMap((result) =>
        result.code === 0
          ? Effect.succeed(result.stdout)
          : Effect.fail(failed(tail(result.stderr || result.stdout))),
      ),
    );

  const works = (command: string, args: ReadonlyArray<string>) =>
    run(command, args, { timeout: "30 seconds" }).pipe(
      Effect.map((result) => result.code === 0),
      Effect.orElseSucceed(() => false),
    );

  const lists = (command: string, args: ReadonlyArray<string>) =>
    run(command, args, { timeout: "30 seconds" }).pipe(
      Effect.map(
        (result) =>
          result.code === 0 && result.stdout.split("\n").some((line) => line.trim() === name),
      ),
      Effect.orElseSucceed(() => false),
    );

  const clear = fs
    .remove(directory, { recursive: true, force: true })
    .pipe(Effect.mapError((error) => failed(error.message)));

  /** What an interrupted setup left, so that the next one starts from nothing. */
  const discard = (folder: string) =>
    fs
      .remove(folder, { recursive: true, force: true })
      .pipe(Effect.mapError((error) => failed(error.message)));

  const download = Effect.gen(function* () {
    if (!arch) return yield* failed("this processor is not supported");
    const image = ROOTFS[arch];
    const bytes = yield* http.get(image.url).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.arrayBuffer),
      Effect.timeout("5 minutes"),
      Effect.mapError((error) => failed(`download: ${error.message}`)),
    );
    const content = new Uint8Array(bytes);
    if (NodeCrypto.createHash("sha256").update(content).digest("hex") !== image.sha256) {
      return yield* failed("the download does not match its checksum");
    }
    const file = path.join(directory, "base.tar.gz");
    yield* fs.makeDirectory(directory, { recursive: true }).pipe(
      Effect.andThen(fs.writeFile(file, content)),
      Effect.mapError((error) => failed(error.message)),
    );
    return file;
  });

  const wsl: ComputerHost = {
    missing: works("wsl.exe", ["--version"]).pipe(
      Effect.map((ok) =>
        ok ? null : { what: "wsl", command: "wsl --install --no-distribution", needsAdmin: true },
      ),
    ),
    downloadBytes: base + PACKAGES_DOWNLOAD_BYTES,
    installedBytes: INSTALLED_BYTES,
    exists: lists("wsl.exe", ["--list", "--quiet"]),
    create: Effect.gen(function* () {
      const image = yield* download;
      const disk = path.join(directory, "disk");
      // Only before a first setup ever finished: after one, the disk holds the logins.
      const finished = yield* fs
        .exists(path.join(directory, "installed"))
        .pipe(Effect.mapError((error) => failed(error.message)));
      if (!finished) yield* discard(disk);
      yield* must("wsl.exe", ["--import", name, disk, image, "--version", "2"]);
    }),
    // No Windows disk and no way to start Windows programs from inside.
    secure: Effect.gen(function* () {
      const config = [
        "[automount]",
        "enabled=false",
        "mountFsTab=false",
        "[interop]",
        "enabled=false",
        "appendWindowsPath=false",
        "",
      ].join("\n");
      const written = yield* run(
        "wsl.exe",
        ["-d", name, "-u", "root", "--cd", "/", "-e", "tee", "/etc/wsl.conf"],
        { stdin: config },
      );
      if (written.code !== 0) return yield* failed(tail(written.stderr || written.stdout));
      // Read at boot.
      yield* must("wsl.exe", ["--terminate", name]);
    }),
    inside: (argv) => ({
      command: "wsl.exe",
      args: ["-d", name, "-u", "root", "--cd", "/", "-e", ...argv],
    }),
    mounts: (shares) =>
      shares.map(({ name, writable, path }) => ({ name, writable, source: path })),
    shares: true,
    boot: Effect.void,
    halt: run("wsl.exe", ["--terminate", name], { timeout: "1 minute" }).pipe(Effect.ignore),
    remove: Effect.gen(function* () {
      if (yield* lists("wsl.exe", ["--list", "--quiet"])) {
        yield* run("wsl.exe", ["--terminate", name], { timeout: "1 minute" });
        yield* must("wsl.exe", ["--unregister", name]);
      }
      yield* clear;
    }),
    diskBytes: fs.stat(path.join(directory, "disk", "ext4.vhdx")).pipe(
      Effect.map((info) => Number(info.size)),
      Effect.orElseSucceed(() => null),
    ),
  };

  const rootfs = path.join(directory, "rootfs");
  const linux: ComputerHost = {
    missing: Effect.gen(function* () {
      if (!(yield* works("bwrap", ["--version"]))) {
        return { what: "bubblewrap", command: "sudo apt install bubblewrap", needsAdmin: true };
      }
      return (yield* works("bwrap", ["--unshare-user", "--ro-bind", "/", "/", "true"]))
        ? null
        : { what: "userNamespaces", command: null, needsAdmin: true };
    }),
    downloadBytes: base + PACKAGES_DOWNLOAD_BYTES,
    installedBytes: INSTALLED_BYTES,
    exists: fs
      .exists(path.join(rootfs, "etc", "alpine-release"))
      .pipe(Effect.orElseSucceed(() => false)),
    create: Effect.gen(function* () {
      const image = yield* download;
      // Unpacked aside and moved into place at the end: a computer that exists is a whole one.
      const partial = `${rootfs}.partial`;
      yield* discard(partial);
      yield* fs
        .makeDirectory(partial, { recursive: true })
        .pipe(Effect.mapError((error) => failed(error.message)));
      yield* must("tar", ["-xzf", image, "-C", partial]);
      yield* discard(rootfs);
      yield* fs.rename(partial, rootfs).pipe(Effect.mapError((error) => failed(error.message)));
    }),
    secure: fs
      .makeDirectory(path.join(directory, "run"), { recursive: true })
      .pipe(Effect.mapError((error) => failed(error.message))),
    inside: (argv, shares = []) => ({
      command: "bwrap",
      // `/run` is kept between runs, so that a new supervisor finds the lock of one still closing.
      args: [
        "--die-with-parent",
        "--unshare-user",
        "--uid",
        "0",
        "--gid",
        "0",
        // Lets each screen make a namespace of its own inside this one.
        "--cap-add",
        "CAP_SETFCAP",
        "--bind",
        rootfs,
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
        "--bind",
        path.join(directory, "run"),
        "/run",
        "--ro-bind",
        "/etc/resolv.conf",
        "/etc/resolv.conf",
        // Nothing of the server's environment goes in: it may hold keys.
        "--clearenv",
        "--setenv",
        "PATH",
        "/usr/sbin:/usr/bin:/sbin:/bin",
        "--setenv",
        "HOME",
        "/root",
        ...shares.flatMap((share) => [
          share.writable ? "--bind" : "--ro-bind",
          share.path,
          `/var/lib/joca/shared/${share.name}`,
        ]),
        "--",
        ...argv,
      ],
    }),
    mounts: (shares) => shares.map(({ name, writable }) => ({ name, writable })),
    shares: true,
    boot: Effect.void,
    halt: Effect.void,
    remove: clear,
    diskBytes: run("du", ["-sk", directory], { timeout: "1 minute" }).pipe(
      // `du` complains about what only the sandbox's users may enter, and still adds up.
      Effect.map((result) => Number(/^(\d+)/.exec(result.stdout)?.[1] ?? 0) * 1024 || null),
      Effect.orElseSucceed(() => null),
    ),
  };

  // NOT VERIFIED from here down: no Mac to run it on.
  const lima: ComputerHost = {
    missing: works("limactl", ["--version"]).pipe(
      Effect.map((ok) =>
        ok ? null : { what: "lima", command: "brew install lima", needsAdmin: false },
      ),
    ),
    downloadBytes: (arch === "x64" ? 172_359_680 : 217_579_520) + PACKAGES_DOWNLOAD_BYTES,
    installedBytes: INSTALLED_BYTES,
    exists: lists("limactl", ["list", "--quiet"]),
    create: Effect.gen(function* () {
      const config = path.join(directory, "lima.yaml");
      yield* fs.makeDirectory(directory, { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(config, LIMA_CONFIG)),
        Effect.mapError((error) => failed(error.message)),
      );
      yield* must("limactl", ["start", "--tty=false", `--name=${name}`, config]);
    }),
    secure: must("limactl", ["start", "--tty=false", name]).pipe(Effect.asVoid),
    inside: (argv) => ({
      command: "limactl",
      args: ["shell", "--workdir", "/", name, "sudo", ...argv],
    }),
    mounts: () => [],
    shares: false,
    boot: must("limactl", ["start", "--tty=false", name]).pipe(Effect.asVoid),
    halt: run("limactl", ["stop", name], { timeout: "2 minutes" }).pipe(Effect.ignore),
    remove: Effect.gen(function* () {
      if (yield* lists("limactl", ["list", "--quiet"])) {
        yield* must("limactl", ["delete", "--force", name]);
      }
      yield* clear;
    }),
    diskBytes: Effect.succeed(null),
  };

  const unsupported: ComputerHost = {
    ...linux,
    missing: Effect.succeed({ what: "platform", command: null, needsAdmin: false }),
    exists: Effect.succeed(false),
    shares: false,
  };

  if (!arch) return unsupported;
  return platform === "win32"
    ? wsl
    : platform === "linux"
      ? linux
      : platform === "darwin"
        ? lima
        : unsupported;
});
