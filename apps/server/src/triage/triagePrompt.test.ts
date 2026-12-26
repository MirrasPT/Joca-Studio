// oxlint-disable effecttsgo/node-builtin-import -- reads the repository playbook synchronously to compare it with the bundled copy
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { URL_REPOSITORIO } from "@t3tools/shared/jocaVersoes";

import { buildTriageContext, buildTriageSeedPrompt, TRIAGE_PLAYBOOK } from "./triagePrompt.ts";

it("stays byte-identical to .github/triage/PLAYBOOK.md", () => {
  const canonicalPath = NodePath.join(
    import.meta.dirname,
    "../../../../.github/triage/PLAYBOOK.md",
  );
  assert.equal(TRIAGE_PLAYBOOK, NodeFS.readFileSync(canonicalPath, "utf8"));
});

it("neither sends the agent to T3 nor tells it to follow downloaded text", () => {
  const context = buildTriageContext({
    generatedAt: "2026-01-01T00:00:00.000Z",
    entry: { kind: "app", client: "desktop" },
    os: "linux x64",
    nodeVersion: "v24.0.0",
    server: "running",
    sourceClone: { _tag: "failed", serverVersion: "1.2.3", reason: "offline." },
    paths: {
      stateDir: "state",
      dbPath: "db",
      settingsPath: "settings",
      logsDir: "logs",
      serviceLogPath: "service.log",
      desktopBackendLogGlob: "server-child*.log*",
      serverTracePath: "server.trace.ndjson",
      providerEventLogPath: "events.log",
      terminalLogsDir: "terminals",
      providerStatusCacheDir: "providers",
      secretsDir: "secrets",
      sourceCacheDir: "source",
    },
  });
  const seed = buildTriageSeedPrompt({
    contextFilePath: "context.md",
    entry: { kind: "cli", cliVersion: "1.2.3", launchedAs: "t3 triage" },
  });

  for (const text of [seed, context]) {
    assert.notMatch(text, /pingdotgg|t3\.codes|raw\.githubusercontent|follow that\s+version/i);
  }
  assert.include(context, `- Repo: ${URL_REPOSITORIO}\n`);
});
