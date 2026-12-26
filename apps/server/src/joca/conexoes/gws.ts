// JOCA: CONEXOES — o `gws` (Google Workspace CLI) com uma pasta de config por conta. `personal` usa
// `~/.config/gws` e as outras `~/.config/gws-<id>` (GOOGLE_WORKSPACE_CLI_CONFIG_DIR, `gws --help`, 0.22.5).
// Nada daqui lê o conteúdo das pastas: o estado vem de `gws auth status`, de que só se guardam dois campos.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const CONTA_PRINCIPAL = "personal";
const PASTA_PRINCIPAL = "gws";
const PASTA_DE_CONTA = /^gws-([a-z][a-z0-9_-]{0,39})$/;

export const pastaDaConta = (id: string): string =>
  id === CONTA_PRINCIPAL ? PASTA_PRINCIPAL : `gws-${id}`;

/** The account a `~/.config` folder belongs to, or null for a folder that is not a gws account. */
export const contaDaPasta = (pasta: string): string | null => {
  if (pasta === PASTA_PRINCIPAL) return CONTA_PRINCIPAL;
  return PASTA_DE_CONTA.exec(pasta)?.[1] ?? null;
};

export const caminhoDaConta = Effect.fn("JocaConexoes.caminhoDaConta")(function* (id: string) {
  const { join } = yield* Path.Path;
  return join(yield* HostProcess.HomeDirectory, ".config", pastaDaConta(id));
});

/** Account ids of the gws folders in ~/.config; a missing ~/.config means none. */
export const contasDetetadas = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const pastas = yield* fs
    .readDirectory(join(yield* HostProcess.HomeDirectory, ".config"))
    .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
  return pastas.flatMap((pasta) => {
    const id = contaDaPasta(pasta);
    return id === null ? [] : [id];
  });
});

const VARIAVEIS_DO_SISTEMA = [
  "SystemRoot",
  "APPDATA",
  "LOCALAPPDATA",
  "USERPROFILE",
  "TEMP",
  "TMP",
  "HOME",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
] as const;

/** Only what gws needs to find its keyring, plus the account's folder. */
export const ambienteDoGws = Effect.fn("JocaConexoes.ambienteDoGws")(function* (configDir: string) {
  const env: Record<string, string | undefined> = Object.fromEntries(
    yield* Effect.forEach(VARIAVEIS_DO_SISTEMA, (nome) =>
      Config.String(nome).pipe(
        Effect.option,
        Effect.map((valor) => [nome, Option.getOrUndefined(valor)] as const),
      ),
    ),
  );
  env.GOOGLE_WORKSPACE_CLI_CONFIG_DIR = configDir;
  return env;
});

/** npm installs a .cmd shim on Windows; its native binary keeps arguments out of a shell. */
export const executavelDoGws = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const casa = yield* HostProcess.HomeDirectory;
  const appData = yield* Config.String("APPDATA").pipe(Effect.option);
  const candidatos =
    (yield* HostProcess.Platform) === "win32"
      ? [
          join(
            Option.getOrElse(appData, () => join(casa, "AppData", "Roaming")),
            "npm",
            "node_modules",
            "@googleworkspace",
            "cli",
            "bin",
            "gws.exe",
          ),
        ]
      : [
          "/opt/homebrew/bin/gws",
          "/usr/local/bin/gws",
          "/usr/bin/gws",
          join(casa, ".local", "lib", "node_modules", "@googleworkspace", "cli", "bin", "gws"),
        ];
  const existentes = yield* Effect.filter(candidatos, (ficheiro) =>
    fs.exists(ficheiro).pipe(Effect.orElseSucceed(() => false)),
  );
  return Option.fromNullishOr(existentes[0]);
});

// `gws auth status` prints a JSON object; of it, only these two fields are read.
const EstadoDoGws = Schema.fromJsonString(
  Schema.Struct({
    has_refresh_token: Schema.optional(Schema.Boolean),
    user: Schema.optional(Schema.String),
  }),
);
const lerEstadoDoGws = Schema.decodeUnknownOption(EstadoDoGws);

export type EstadoDaConta =
  | { readonly status: "connected"; readonly user: string | null }
  | { readonly status: "signed-out" | "unknown"; readonly user: null };

export const estadoDoTexto = (texto: string): EstadoDaConta => {
  const inicio = texto.indexOf("{");
  const lido = inicio < 0 ? Option.none() : lerEstadoDoGws(texto.slice(inicio));
  if (Option.isNone(lido)) return { status: "unknown", user: null };
  return lido.value.has_refresh_token === true
    ? { status: "connected", user: lido.value.user?.trim() || null }
    : { status: "signed-out", user: null };
};

/** `gws auth status` for one account; a missing binary, an error or a slow answer is «unknown». */
export const estadoDaConta = Effect.fn("JocaConexoes.estadoDaConta")(
  function* (executavel: string, configDir: string) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const processo = yield* spawner.spawn(
      ChildProcess.make(executavel, ["auth", "status"], {
        cwd: configDir,
        env: yield* ambienteDoGws(configDir),
        stdin: "ignore",
        stderr: "ignore",
        windowsHide: true,
      }),
    );
    const texto = yield* processo.stdout.pipe(
      Stream.decodeText(),
      Stream.runFold(
        () => "",
        (acumulado, parte) => (acumulado.length > 256 * 1024 ? acumulado : acumulado + parte),
      ),
    );
    return estadoDoTexto(texto);
  },
  Effect.scoped,
  Effect.timeoutOrElse({
    duration: "10 seconds",
    orElse: () => Effect.succeed<EstadoDaConta>({ status: "unknown", user: null }),
  }),
  Effect.orElseSucceed((): EstadoDaConta => ({ status: "unknown", user: null })),
);

// The version the house checked (`gws --help`, 2026-10-07); a newer one may change `auth status`.
const PACOTE_DO_GWS = "@googleworkspace/cli@0.22.5";

/**
 * Installs gws with npm where it is missing. Windows uses npm's own folder (no admin there); elsewhere
 * `~/.local`, so it needs no sudo. True when npm finished without error.
 */
export const instalarGws = Effect.gen(function* () {
  const { join } = yield* Path.Path;
  const casa = yield* HostProcess.HomeDirectory;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const comando =
    (yield* HostProcess.Platform) === "win32"
      ? ChildProcess.make("cmd.exe", ["/d", "/c", "npm", "install", "-g", PACOTE_DO_GWS], {
          extendEnv: true,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          windowsHide: true,
        })
      : ChildProcess.make(
          "npm",
          ["install", "-g", "--prefix", join(casa, ".local"), PACOTE_DO_GWS],
          { extendEnv: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
        );
  const processo = yield* spawner.spawn(comando);
  return (yield* processo.exitCode) === 0;
}).pipe(
  Effect.scoped,
  Effect.timeout("3 minutes"),
  Effect.orElseSucceed(() => false),
);
