// JOCA: CONEXOES — Definições → Conexões no servidor: chaves de API (valor no ServerSecretStore,
// metadados em `jocaApiKeys`), contas Google do gws e CLIs com sessão. As chaves ativas entram no
// `process.env` do servidor, que é o ambiente de base de todos os fornecedores (HostProcess.Environment).
import {
  type JocaApiKey,
  JocaConnectionError,
  type JocaConnectionsReadInput,
  type JocaConnectionLoginFinishInput,
  type JocaConnectionLoginInput,
  type JocaConnectionsSnapshot,
  type JocaConnectionsUpdateInput,
  type JocaCliView,
  type JocaGoogleAccountView,
  type ServerSettings,
  WS_METHODS,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { desligarLigacao, ligacaoVisivel } from "../tarefas/ligacao.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import {
  caminhoDaConta,
  contasDetetadas,
  type EstadoDaConta,
  estadoDaConta,
  executavelDoGws,
  pastaDaConta,
} from "./gws.ts";
import { acabarEntradaGh, comecarEntradaGh } from "./entradaGh.ts";
import { acabarEntradaGws, comecarEntradaGws } from "./entradaGws.ts";

const erro = (reason: JocaConnectionError["reason"], detail: string) =>
  new JocaConnectionError({ reason, detail });

export const nomeDoSegredo = (id: string) => `joca-conexao-${id}`;

/** Variables that steer how processes start or where they read from; a key never replaces them. */
const VARIAVEIS_PROIBIDAS = new Set([
  "PATH",
  "PATHEXT",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "SYSTEMROOT",
  "COMSPEC",
  "SHELL",
  "TEMP",
  "TMP",
  "NODE_OPTIONS",
  "NODE_PATH",
  "ELECTRON_RUN_AS_NODE",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "PYTHONPATH",
  "PYTHONSTARTUP",
]);

export const validarVariavel = (bruta: string): string | JocaConnectionError => {
  const nome = bruta.trim();
  if (!/^[A-Z_][A-Z0-9_]{0,127}$/.test(nome)) {
    return erro("invalid", "The variable name uses capital letters, digits and _ only.");
  }
  if (VARIAVEIS_PROIBIDAS.has(nome) || nome.startsWith("DYLD_") || nome.startsWith("T3_")) {
    return erro("invalid", `${nome} controls how programs start, so it can't hold a key.`);
  }
  return nome;
};

/** Never quotes the value. */
export const validarChave = (bruta: string): string | JocaConnectionError => {
  const valor = bruta.trim();
  if (valor.length === 0) return erro("invalid", "The key is empty.");
  if (/\s/.test(valor) || valor.length > 4096) {
    return erro("invalid", "Expected one key without spaces or line breaks.");
  }
  return valor;
};

const validarNome = (bruto: string): string | JocaConnectionError => {
  const nome = bruto.trim();
  return nome.length === 0 || nome.length > 80
    ? erro("invalid", "The name needs between 1 and 80 characters.")
    : nome;
};

/** An id from the name, unique among `usados`. */
export const idNovo = (nome: string, usados: ReadonlySet<string>): string => {
  const base =
    nome
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "")
      .slice(0, 32) || "chave";
  let id = base;
  for (let n = 2; usados.has(id); n++) id = `${base}-${n}`;
  return id;
};

const validarIdDeConta = (bruto: string): string | JocaConnectionError => {
  const id = bruto.trim().toLowerCase();
  return /^[a-z][a-z0-9_-]{0,39}$/.test(id)
    ? id
    : erro(
        "invalid",
        "The account name uses lowercase letters, digits, - and _, starting with a letter.",
      );
};

// Os valores que o processo tinha antes de o JOCA mexer, para os repor ao desligar uma chave.
const originais = new Map<string, string | undefined>();

/** Sets the active keys in `env` and restores what a key that went away had replaced. */
export function aplicarChaves(
  env: NodeJS.ProcessEnv,
  ativas: ReadonlyArray<{ readonly variable: string; readonly value: string }>,
  guardados: Map<string, string | undefined> = originais,
) {
  const agora = new Set(ativas.map((chave) => chave.variable));
  for (const [nome, anterior] of guardados) {
    if (agora.has(nome)) continue;
    if (anterior === undefined) delete env[nome];
    else env[nome] = anterior;
    guardados.delete(nome);
  }
  for (const { variable, value } of ativas) {
    if (!guardados.has(variable)) guardados.set(variable, env[variable]);
    env[variable] = value;
  }
}

const lerSegredo = Effect.fn("JocaConexoes.lerSegredo")(
  function* (id: string) {
    const cofre = yield* ServerSecretStore.ServerSecretStore;
    return Option.map(yield* cofre.get(nomeDoSegredo(id)), (bytes) =>
      new TextDecoder().decode(bytes),
    );
  },
  (efeito, id) =>
    efeito.pipe(
      Effect.catch(() =>
        Effect.logWarning("JOCA could not read a connection key", { connection: id }).pipe(
          Effect.as(Option.none<string>()),
        ),
      ),
    ),
);

/** Puts the enabled keys of these settings into the server's environment. */
const injetarChaves = Effect.fn("JocaConexoes.injetarChaves")(function* (
  chaves: ReadonlyArray<JocaApiKey>,
) {
  const ativas: Array<{ variable: string; value: string }> = [];
  for (const chave of chaves) {
    if (!chave.enabled) continue;
    const valor = yield* lerSegredo(chave.id);
    if (Option.isSome(valor)) ativas.push({ variable: chave.variable, value: valor.value });
  }
  aplicarChaves(yield* HostProcess.Environment, ativas);
});

/** At start-up, before the providers read their environment, and after every settings change. */
export const layerInjetar = Layer.effectDiscard(
  Effect.gen(function* () {
    const settings = yield* ServerSettingsService;
    const mudancas = yield* settings.subscribeChanges;
    const atual = yield* settings.getSettings.pipe(Effect.option);
    if (Option.isSome(atual)) yield* injetarChaves(atual.value.jocaApiKeys);
    yield* mudancas.pipe(
      Stream.map((s) => s.jocaApiKeys),
      Stream.changes,
      Stream.runForEach(injetarChaves),
      Effect.forkScoped,
    );
  }),
);

export const contasGoogle = (
  settings: ServerSettings,
  detetadas: ReadonlyArray<string>,
): ReadonlyArray<Pick<JocaGoogleAccountView, "id" | "label" | "folder" | "source">> => {
  const vistas = new Map<
    string,
    Pick<JocaGoogleAccountView, "id" | "label" | "folder" | "source">
  >();
  for (const conta of settings.jocaGoogleAccounts) {
    vistas.set(conta.id, {
      id: conta.id,
      label: conta.label,
      folder: pastaDaConta(conta.id),
      source: "settings",
    });
  }
  for (const id of detetadas) {
    const existente = vistas.get(id);
    vistas.set(
      id,
      existente === undefined
        ? { id, label: id, folder: pastaDaConta(id), source: "detected" }
        : { ...existente, source: "both" },
    );
  }
  return [...vistas.values()].toSorted((a, b) => a.id.localeCompare(b.id));
};

const GhEstado = Schema.fromJsonString(
  Schema.Struct({
    hosts: Schema.Record(
      Schema.String,
      Schema.Array(
        Schema.Struct({
          login: Schema.optional(Schema.String),
          active: Schema.optional(Schema.Boolean),
          state: Schema.optional(Schema.String),
        }),
      ),
    ),
  }),
);
const lerGh = Schema.decodeUnknownOption(GhEstado);

export const contasDoGh = (texto: string): JocaCliView["accounts"] => {
  const lido = lerGh(texto.slice(Math.max(0, texto.indexOf("{"))));
  if (Option.isNone(lido)) return [];
  return Object.values(lido.value.hosts).flatMap((contas) =>
    contas.flatMap((conta) =>
      conta.login === undefined || conta.state !== "success"
        ? []
        : [{ login: conta.login, active: conta.active === true }],
    ),
  );
};

/** stdout of a short command. */
const correrCurto = Effect.fn("JocaConexoes.correrCurto")(function* (
  comando: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const processo = yield* spawner.spawn(
    ChildProcess.make(comando, args, {
      extendEnv: true,
      stdin: "ignore",
      stderr: "ignore",
      windowsHide: true,
    }),
  );
  return yield* processo.stdout.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acumulado, parte) => (acumulado.length > 256 * 1024 ? acumulado : acumulado + parte),
    ),
  );
}, Effect.scoped);

const ghSemResposta: JocaCliView = {
  id: "gh",
  installed: false,
  accounts: [],
  loginCommand: "gh auth login",
};

// What each service said last, so the page opens with it instead of waiting.
let ultimoGh: JocaCliView | undefined;
const ultimasContas = new Map<string, EstadoDaConta>();

/** Fails only when gh takes too long: not being installed is an answer. */
const estadoDoGh = correrCurto("gh", ["auth", "status", "--json", "hosts", "--no-refresh"]).pipe(
  Effect.option,
  Effect.map((texto): JocaCliView => ({
    ...ghSemResposta,
    installed: Option.isSome(texto),
    accounts: Option.match(texto, { onNone: () => [], onSome: contasDoGh }),
  })),
  Effect.timeoutOrElse({
    duration: "10 seconds",
    orElse: () => Effect.fail(erro("io", "GitHub did not answer in time.")),
  }),
  Effect.tap((gh) =>
    Effect.sync(() => {
      ultimoGh = gh;
    }),
  ),
);

/** Everything the page and JOCA show; no secret leaves here. */
export const lerConexoes = Effect.fn("JocaConexoes.ler")(function* (
  part?: JocaConnectionsReadInput["part"],
) {
  const lerContas = part === undefined || part === "google";
  const settings = yield* (yield* ServerSettingsService).getSettings.pipe(
    Effect.mapError(() => erro("io", "Could not read the settings.")),
  );
  const fs = yield* FileSystem.FileSystem;
  const apiKeys = yield* Effect.forEach(settings.jocaApiKeys, (chave) =>
    lerSegredo(chave.id).pipe(Effect.map((valor) => ({ ...chave, stored: Option.isSome(valor) }))),
  );
  const gws = yield* executavelDoGws;
  const googleAccounts = yield* Effect.forEach(
    contasGoogle(settings, yield* contasDetetadas),
    (conta) =>
      Effect.gen(function* () {
        const pasta = yield* caminhoDaConta(conta.id);
        const existe = yield* fs.exists(pasta).pipe(Effect.orElseSucceed(() => false));
        const estado: EstadoDaConta = !existe
          ? { status: "signed-out", user: null }
          : Option.isNone(gws)
            ? { status: "unknown", user: null }
            : lerContas
              ? yield* estadoDaConta(gws.value, pasta)
              : (ultimasContas.get(conta.id) ?? { status: "unknown", user: null });
        if (lerContas) ultimasContas.set(conta.id, estado);
        return { ...conta, ...estado } satisfies JocaGoogleAccountView;
      }),
    { concurrency: 4 },
  );
  const gh =
    part === "known" || part === "google"
      ? (ultimoGh ?? ghSemResposta)
      : part === "github"
        ? yield* estadoDoGh
        : yield* estadoDoGh.pipe(
            Effect.orElseSucceed((): JocaCliView => ({ ...ghSemResposta, unconfirmed: true })),
          );
  const clis: ReadonlyArray<JocaCliView> = [
    { id: "gws", installed: Option.isSome(gws), accounts: [], loginCommand: "gws auth login" },
    gh,
  ];
  // JOCA: TAREFAS — its name and domain; the address's path and the token never leave the server.
  const servico = ligacaoVisivel();
  return {
    apiKeys,
    googleAccounts,
    clis,
    ...(servico === undefined ? {} : { tasks: { name: servico.nome, domain: servico.dominio } }),
  } satisfies JocaConnectionsSnapshot;
});

const eErro = Schema.is(JocaConnectionError);
const ou = <A>(valor: A | JocaConnectionError) =>
  eErro(valor) ? Effect.fail(valor) : Effect.succeed(valor);

export const atualizarConexoes = Effect.fn("JocaConexoes.atualizar")(function* (
  input: JocaConnectionsUpdateInput,
) {
  const servico = yield* ServerSettingsService;
  const cofre = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* servico.getSettings.pipe(
    Effect.mapError(() => erro("io", "Could not read the settings.")),
  );
  const gravar = (patch: Parameters<typeof servico.updateSettings>[0]) =>
    servico
      .updateSettings(patch)
      .pipe(Effect.mapError(() => erro("io", "Could not save the settings.")));
  const falhaDoCofre = () => erro("io", "Could not reach the secret store.");

  switch (input.action) {
    case "apiKeySave": {
      const label = yield* ou(validarNome(input.label));
      const variable = yield* ou(validarVariavel(input.variable));
      const existente =
        input.id === undefined ? undefined : settings.jocaApiKeys.find((k) => k.id === input.id);
      if (input.id !== undefined && existente === undefined) {
        return yield* erro("not-found", "That key is no longer in the list.");
      }
      if (settings.jocaApiKeys.some((k) => k.variable === variable && k.id !== input.id)) {
        return yield* erro("invalid", `Another key already uses ${variable}.`);
      }
      const valorBruto = input.value?.trim() ?? "";
      if (existente === undefined && valorBruto.length === 0) {
        return yield* erro("invalid", "Paste the key.");
      }
      const valor = valorBruto.length === 0 ? undefined : yield* ou(validarChave(valorBruto));
      const id = existente?.id ?? idNovo(label, new Set(settings.jocaApiKeys.map((k) => k.id)));
      if (valor !== undefined) {
        yield* cofre
          .set(nomeDoSegredo(id), new TextEncoder().encode(valor))
          .pipe(Effect.mapError(falhaDoCofre));
      }
      const chave: JocaApiKey = {
        id,
        label,
        variable,
        enabled: input.enabled ?? existente?.enabled ?? true,
        last4: valor === undefined ? (existente?.last4 ?? "") : valor.slice(-4),
        connectedAt:
          valor === undefined && existente !== undefined
            ? existente.connectedAt
            : DateTime.formatIso(yield* DateTime.now),
      };
      yield* gravar({
        jocaApiKeys:
          existente === undefined
            ? [...settings.jocaApiKeys, chave]
            : settings.jocaApiKeys.map((k) => (k.id === id ? chave : k)),
      });
      break;
    }
    case "apiKeyRemove": {
      yield* gravar({ jocaApiKeys: settings.jocaApiKeys.filter((k) => k.id !== input.id) });
      yield* cofre.remove(nomeDoSegredo(input.id)).pipe(Effect.mapError(falhaDoCofre));
      break;
    }
    case "googleAccountSave": {
      const id = yield* ou(validarIdDeConta(input.id));
      const label = yield* ou(validarNome(input.label));
      const outras = settings.jocaGoogleAccounts.filter((conta) => conta.id !== id);
      yield* gravar({ jocaGoogleAccounts: [...outras, { id, label }] });
      break;
    }
    case "googleAccountRemove": {
      // Only the name goes; the gws folder and its sign-in stay where they are.
      yield* gravar({
        jocaGoogleAccounts: settings.jocaGoogleAccounts.filter((conta) => conta.id !== input.id),
      });
      break;
    }
    case "tasksRemove": {
      // JOCA: TAREFAS
      yield* desligarLigacao.pipe(Effect.mapError(falhaDoCofre));
      break;
    }
  }
  return yield* lerConexoes("known");
});

const aspasPosix = (texto: string) => `'${texto.replaceAll("'", `'\\''`)}'`;

/** The login command as the owner would type it, and the variables it needs. */
export const comandoDeLogin = (
  input: JocaConnectionLoginInput,
  pasta: string | undefined,
  plataforma: string,
): { readonly texto: string; readonly env: Record<string, string> } => {
  if (input.cli === "gh" || pasta === undefined) return { texto: "gh auth login", env: {} };
  const texto =
    plataforma === "win32"
      ? `set "GOOGLE_WORKSPACE_CLI_CONFIG_DIR=${pasta}" && gws auth login`
      : `GOOGLE_WORKSPACE_CLI_CONFIG_DIR=${aspasPosix(pasta)} gws auth login`;
  return { texto, env: { GOOGLE_WORKSPACE_CLI_CONFIG_DIR: pasta } };
};

/** Starts the sign-in here and returns the page to approve on, from any browser on any computer. */
const abrirLogin = Effect.fn("JocaConexoes.abrirLogin")(function* (
  input: JocaConnectionLoginInput,
) {
  const plataforma = yield* HostProcess.Platform;
  const pasta = input.cli === "gws" ? yield* caminhoDaConta(input.accountId) : undefined;
  const { texto } = comandoDeLogin(input, pasta, plataforma);
  if (input.cli === "gws") {
    const authorizationUrl = yield* comecarEntradaGws(input.accountId);
    return { opened: false, command: texto, authorizationUrl };
  }
  const { url, userCode } = yield* comecarEntradaGh();
  return { opened: false, command: texto, authorizationUrl: url, userCode };
});

/** The three handlers for ws.ts, with the services they use already in hand. */
export const rpcDasConexoes = Effect.gen(function* () {
  const contexto = yield* Effect.context<
    | ServerSettingsService
    | ServerSecretStore.ServerSecretStore
    | SqlClient.SqlClient
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner
  >();
  return {
    [WS_METHODS.jocaConnectionsRead]: ({ part }: JocaConnectionsReadInput) =>
      lerConexoes(part).pipe(Effect.provideContext(contexto)),
    [WS_METHODS.jocaConnectionsUpdate]: (input: JocaConnectionsUpdateInput) =>
      atualizarConexoes(input).pipe(Effect.provideContext(contexto)),
    [WS_METHODS.jocaConnectionLogin]: (input: JocaConnectionLoginInput) =>
      abrirLogin(input).pipe(Effect.provideContext(contexto)),
    [WS_METHODS.jocaConnectionLoginFinish]: (input: JocaConnectionLoginFinishInput) =>
      (input.cli === "gh"
        ? acabarEntradaGh()
        : acabarEntradaGws(input.accountId, input.callbackUrl)
      ).pipe(Effect.provideContext(contexto)),
  };
});

/** For `joca_consult connections`: names and states only. */
export const textoDasConexoes = (
  conexoes: JocaConnectionsSnapshot,
  mcpServers: ServerSettings["mcpServers"],
): string => {
  const linhas: Array<string> = [];
  // JOCA: TAREFAS
  if (conexoes.tasks !== undefined) {
    linhas.push(`Task service: «${conexoes.tasks.name}» (tasks_list, tasks_request).`);
  }
  const contas = conexoes.googleAccounts.map(
    (c) =>
      `- ${c.id}${c.label === c.id ? "" : ` («${c.label}»)`}: ${c.status}${c.user === null ? "" : ` as ${c.user}`}`,
  );
  linhas.push("Google accounts (gws):", ...(contas.length > 0 ? contas : ["- none"]));
  const chaves = conexoes.apiKeys.map(
    (k) => `- ${k.label} → ${k.variable}: ${k.enabled && k.stored ? "on" : "off"}`,
  );
  linhas.push(
    "API keys (environment variables in every agent):",
    ...(chaves.length > 0 ? chaves : ["- none"]),
  );
  const mcp = Object.entries(mcpServers).map(
    ([nome, s]) => `- ${nome} (${s.transport.type}): ${s.enabled ? "on" : "off"}`,
  );
  linhas.push("MCP servers (every agent):", ...(mcp.length > 0 ? mcp : ["- none"]));
  linhas.push(
    "CLIs:",
    ...conexoes.clis.map((c) =>
      c.unconfirmed
        ? `- ${c.id}: could not be checked now`
        : `- ${c.id}: ${c.installed ? "installed" : "not installed"}${c.accounts.length > 0 ? `, signed in as ${c.accounts.map((a) => a.login).join(", ")}` : ""}`,
    ),
  );
  return linhas.join("\n");
};
