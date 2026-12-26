import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const DECISOES = "apps/server/src/joca/assistente/rotinas/decisao";
const CLOUD_SPEECH = "apps/server/src/speech/CloudSpeech.ts";
const MODELO = `${DECISOES}/ModeloDeDecisao.ts`;

const SCREEN = "apps/server/src/joca/ecra";

/** Services that charge for a call, and the file that takes each one to the spend ledger. */
const PAID: Readonly<
  Record<string, { readonly from: string; readonly ledger: string; readonly opens?: string }>
> = {
  "https://api.openai.com/v1/responses": { from: `${DECISOES}/openai.ts`, ledger: MODELO },
  "https://api.typesafe.ai/v1/systemone": { from: `${DECISOES}/jev.ts`, ledger: MODELO },
  "https://generativelanguage.googleapis.com/v1beta/interactions": {
    from: `${DECISOES}/gemini.ts`,
    ledger: MODELO,
  },
  // A screen recording holds its cost with its own pair of calls.
  "https://generativelanguage.googleapis.com": {
    from: `${SCREEN}/modelos.ts`,
    ledger: `${SCREEN}/JocaEcra.ts`,
    opens: "reservarOrcamentoDoEcra(",
  },
  ...Object.fromEntries(
    [
      "https://api.openai.com/v1/audio/transcriptions",
      "https://api.x.ai/v1/stt",
      "https://api.x.ai/v1/tts",
      "https://openrouter.ai/api/v1/audio/transcriptions",
      "https://openrouter.ai/api/v1/audio/speech",
      "https://api.elevenlabs.io",
      "https://api.elevenlabs.io/v1/speech-to-text",
    ].map((url) => [url, { from: CLOUD_SPEECH, ledger: CLOUD_SPEECH }]),
  ),
};

/** On a service that charges: lists, sign-ins and what is left of a plan cost nothing to ask. */
const FREE: Readonly<Record<string, ReadonlyArray<string>>> = {
  "https://api.anthropic.com": ["apps/server/src/provider/claudeResetCredits.ts"],
  "https://api.anthropic.com/api/oauth/usage": ["apps/server/src/usage/cliproxyApi.ts"],
  // The address an agent is given to call with the person's own account.
  "https://api.openai.com/v1": [
    "apps/server/src/provider/CodexChatGptAuth.ts",
    "apps/server/src/provider/CodexManagedRuntime.ts",
  ],
  "https://api.openai.com/v1/models": [
    "apps/server/src/provider/CodexChatGptModels.ts",
    "apps/server/src/provider/CodexManagedRuntime.ts",
  ],
  "https://api.x.ai/v1/tts/voices": [CLOUD_SPEECH],
  "https://openrouter.ai/api/v1/models": [CLOUD_SPEECH],
  "https://openrouter.ai/api/v1/auth/keys": ["apps/server/src/speech/OpenRouterSignIn.ts"],
  "https://openrouter.ai/auth": ["apps/server/src/speech/OpenRouterSignIn.ts"],
};

/** Hosts that charge by use: each address on them is listed above, with the file that has it. */
const BILLED_HOSTS = new Set([
  ...Object.keys(PAID).map((url) => new URL(url).host),
  "api.anthropic.com",
]);

/** Hosts that never charge by use, whatever the path. */
const FREE_HOSTS = new Set(
  `1.1.1.1 accounts.google.com agent-plugins.org agentclientprotocol.com aistudio.google.com
  antigravity-cli-auto-updater-974169037036.us-central1.run.app antigravity.google api.bitbucket.org
  api.cursor.com codeload.github.com api.expo.dev api.github.com api.linear.app api.meta.ai api2.cursor.sh app.t3.codes
  auth.openai.com bitbucket.org cdn.agentclientprotocol.com chatgpt.com claude.ai
  cli-chat-proxy.grok.com cli.github.com codeberg.org cursor.com dev.azure.com developers.openai.com dl-cdn.alpinelinux.org
  docs.typesafe.ai docs.x.ai downloads.claude.ai downloads.cursor.com duckduckgo.com elevenlabs.io
  fcm.googleapis.com git-scm.com git.cafe gitea.com github.com github.githubassets.com gitlab.com
  huggingface.co id.atlassian.com json-schema.org kagi.com linear.app
  login.tailscale.com oauth2.googleapis.com open-vsx.org opencode.ai
  openoffice.org origin.cursor.com platform.openai.com raw.githubusercontent.com registry.npmjs.org
  releases.fx.sh releases.openai.com schemas.microsoft.com search.brave.com source.tanstack.com
  storage.googleapis.com t2.gstatic.com t3.codes www.apple.com www.bing.com www.daisy.org
  www.ecosia.org www.google.com www.googleapis.com www.idpf.org www.jsonrpc.org www.w3.org
  github.com.helper`.split(/\s+/u),
);

/** This machine, and names that are reserved never to exist. */
const NOWHERE = /^(localhost|127\.0\.0\.1|(.+\.)?example\.com|.+\.(invalid|localhost))$/u;

const isSource = (file: string) =>
  file.endsWith(".ts") && !/(\.test|\.testkit|\.d|\.integration)\.ts$/u.test(file);

it.effect("takes every paid service the server calls through the spend ledger", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.resolve(import.meta.dirname, "../../../../..");
    const read = (file: string) => fs.readFileString(path.join(root, file));
    const packages = yield* fs.readDirectory(path.join(root, "packages"));
    const seen = new Set<string>();
    const unknown: Array<string> = [];
    for (const folder of ["apps/server/src", ...packages.map((name) => `packages/${name}/src`)]) {
      if (!(yield* fs.exists(path.join(root, folder)))) continue;
      const files = yield* fs.readDirectory(path.join(root, folder), { recursive: true });
      for (const name of files.filter(isSource)) {
        const file = `${folder}/${name.replaceAll("\\", "/")}`;
        const code = (yield* read(file)).replaceAll(/^\s*(\/\/|\*|\/\*).*$/gmu, "");
        for (const [raw, rest = ""] of code.matchAll(/(?:https?|wss?):\/\/([^\s"'`?<>,;)]*)/gu)) {
          const host = /^[\w.-]*/u.exec(rest)![0];
          // Put together as the app runs, as for a company's own GitHub: no name to check here.
          if (!/\w/u.test(host) || (rest.startsWith(`${host}\${`) && /[.-]$/u.test(host))) continue;
          const url = raw.replace(/\/(\$\{.*)?$/u, "");
          if (PAID[url]?.from === file) seen.add(url);
          else if (BILLED_HOSTS.has(host)) {
            if (!FREE[url]?.includes(file)) unknown.push(`${file}: ${url}`);
          } else if (!FREE_HOSTS.has(host) && !NOWHERE.test(host)) {
            unknown.push(`${file}: ${url}`);
          }
        }
      }
    }
    // A new address: does a call to it cost money? Then open its account with `abrirConta` first.
    assert.deepEqual(unknown, []);
    assert.deepEqual([...seen].toSorted(), Object.keys(PAID).toSorted());
    for (const { ledger, opens = "abrirConta(" } of Object.values(PAID)) {
      assert.include(yield* read(ledger), opens);
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
