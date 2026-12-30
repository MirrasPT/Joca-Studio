// What the app says when an agent fails is written by the computer and translated by both apps. Every
// text here comes out of the function that composes it, through each app's error translator.
import type { SDKAPIRetryMessage, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  CommandId,
  GitPullRequestMaterializationError,
  ProjectId,
  type ServerProvider,
} from "@t3tools/contracts";
import { acpUnfinishedStopMessage } from "@t3tools/provider-acp/server/adapter";
import {
  CursorAgentSdkRunnerError,
  cursorSdkFailureMessage,
} from "@t3tools/provider-cursor/server/CursorAgentSdk";
import { ProviderAdapterDriverCreateError } from "@t3tools/provider-core/server/adapterDriver";
import { ProviderCredentialError, ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { IdAllocatorV2AllocationError } from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  ContextHandoffBackgroundWorkError,
  ContextHandoffBudgetError,
  makeProviderFailure,
} from "@t3tools/provider-core/server/failure";
import { ProviderSdkError, providerSdkPreparing } from "@t3tools/provider-core/server/ProviderSdks";
import {
  ProviderCommandNotFoundError,
  ProviderProbeOutputLimitError,
} from "@t3tools/provider-core/server/snapshotProbe";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import * as PlatformError from "effect/PlatformError";
import * as EffectAcpErrors from "effect-acp/errors";
import * as CodexErrors from "effect-codex-app-server/errors";
import { describe, expect, it } from "vite-plus/test";

import {
  criarTradutor,
  errosNaWeb,
  errosNoTelemovel,
} from "../../../../packages/client-runtime/src/joca/textos/dicionario.ts";
import { JOCA_AREA_TEXTS } from "../../../../packages/client-runtime/src/joca/textos/registo.ts";
import { jocaTextoDaMarca } from "../../../../packages/client-runtime/src/joca/marca.ts";
import marcaTelemovel from "../../../mobile/src/joca/i18n/marca-servidor.json" with { type: "json" };
import ptTelemovel from "../../../mobile/src/joca/i18n/pt-PT.json" with { type: "json" };
import marcaEn from "../../../web/src/joca/i18n/marca-en.json" with { type: "json" };
import marcaWeb from "../../../web/src/joca/i18n/marca-servidor.json" with { type: "json" };
import ptWeb from "../../../web/src/joca/i18n/pt-PT.json" with { type: "json" };
import { mcpSignInDetails } from "../mcpApps/McpSignIn.ts";
import * as Claude from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import {
  ClaudeAgentSdkQueryRunnerError,
  ClaudeSettingsLaunchArgError,
} from "../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import {
  codexSignInNotAccepted,
  codexSignInNotFinished,
} from "../orchestration-v2/Adapters/CodexAdapter.ts";
import { START_GAVE_UP_MESSAGE } from "../orchestration-v2/ProviderTurnStartService.ts";
import { RuntimePolicyAboveCeilingError } from "../orchestration-v2/RuntimePolicy.ts";
import { projectMutationFailureMessage } from "../project/ProjectMutation.ts";
import {
  ProjectConflictError,
  ProjectNotFoundError,
  ProjectOperationError,
} from "../project/ProjectService.ts";
import {
  applyProviderCompatibility,
  brokenRuntimeError,
} from "../provider/providerCompatibility.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";

const web = criarTradutor(
  jocaTextoDaMarca,
  [marcaEn, marcaWeb, ptWeb, JOCA_AREA_TEXTS].map(errosNaWeb),
);
const mobile = criarTradutor(jocaTextoDaMarca, [
  marcaTelemovel,
  errosNoTelemovel({
    exatas: { ...ptTelemovel.exatas, ...JOCA_AREA_TEXTS.exatas },
    padroes: { ...ptTelemovel.padroes, ...JOCA_AREA_TEXTS.padroes },
  }),
]);
const shown = [web, mobile].map((translate) => (text: string) => translate(text) ?? text);

// Words that only an English sentence has.
const ENGLISH = /\b(the|and|not|could|was|is|are|failed|check|then|with|your|provider|this|T3)\b/i;

const driver = ProviderDriverKind.make("codex");
const providerSessionId = ProviderSessionId.make("provider-session:1");
const providerThreadId = ProviderThreadId.make("provider-thread:1");
const providerTurnId = ProviderTurnId.make("provider-turn:1");
const threadId = ThreadId.make("thread:1");
const runId = RunId.make("run:1");
const requestId = RuntimeRequestId.make("request:1");
const ids = { driver, providerSessionId, providerThreadId, providerTurnId, threadId, runId };

/** The four wrappers whose name `failure.ts` turns into a sentence. */
const stages = [
  undefined,
  ProviderAdapter.ProviderAdapterTurnStartError,
  ProviderAdapter.ProviderAdapterEventStreamError,
  ProviderAdapter.ProviderAdapterOpenSessionError,
  ProviderAdapter.ProviderAdapterResumeThreadError,
].map((Wrapper) => (cause: unknown) => (Wrapper ? new Wrapper({ ...ids, cause }) : cause));

const exits = [{}, { code: 1 }, { signal: "SIGKILL" }].flatMap((how) =>
  [undefined, "open: Operation not permitted (EPERM)"].flatMap((stderr) => {
    const exit = { ...how, ...(stderr === undefined ? {} : { stderr }) };
    return [
      new CodexErrors.CodexAppServerProcessExitedError(exit),
      new EffectAcpErrors.AcpProcessExitedError(exit),
    ];
  }),
);

const claudeExit = (errorClass: string, telemetryMessage: string) =>
  Claude.claudeProcessExitFailure(
    Cause.fail(
      new ClaudeAgentSdkQueryRunnerError({
        method: "query",
        cause: { errorClass, telemetryMessage },
      }),
    ),
  )?.message;

const claudeResult = (terminalReason: string, apiErrorStatus: number | null = null) =>
  Claude.providerFailureFromResult(
    {
      type: "result",
      subtype: "success",
      is_error: true,
      terminal_reason: terminalReason,
      api_error_status: apiErrorStatus,
      result: "",
    } as unknown as SDKResultMessage,
    DateTime.makeUnsafe(0),
  )?.message;

const failureMessages = () => [
  makeProviderFailure({}).message,
  makeProviderFailure({ message: "413 Request Entity Too Large" }).message,
  START_GAVE_UP_MESSAGE,
  new RuntimePolicyAboveCeilingError({
    threadId,
    runtimeMode: "full-access",
    maxRuntimeMode: "full-access",
    organization: "",
    assistantsStopped: true,
  }).message,
  makeProviderFailure({ cause: new ContextHandoffBudgetError() }).message,
  makeProviderFailure({ cause: new ContextHandoffBackgroundWorkError() }).message,
  makeProviderFailure({ cause: { _tag: "ContextHandoffDeliveryUncertainError" } }).message,
  makeProviderFailure({
    cause: new EffectAcpErrors.AcpRequestError({ code: -32000, errorMessage: "auth_required" }),
  }).message,
  ...[
    "goal objective must not be empty",
    "goal objective must be at most 4000 characters",
    "invalid value for `approval_policy`: `Never` is not in the allowed set [OnRequest]",
    "managed requirements do not allow `danger`",
  ].map(
    (errorMessage) =>
      makeProviderFailure({
        cause: new CodexErrors.CodexAppServerRequestError({
          code: -32600,
          method: "thread/goal/set",
          errorMessage,
        }),
      }).message,
  ),
  ...[
    "A goal objective is limited to 4000 characters (got 5000).",
    "No paused goal to resume.",
  ].map(
    (message) =>
      makeProviderFailure({
        cause: { _tag: "CommandExecutionError", command: "goal", message },
      }).message,
  ),
  // Each stage, alone and with each reason it can give.
  ...stages.flatMap((wrap) =>
    [
      undefined,
      ...(["previous_turn_active", "attachment_unreadable"] as const).map(
        (reason) =>
          new ProviderAdapter.ProviderAdapterProtocolError({ driver, detail: "x", reason }),
      ),
    ].map((cause) => makeProviderFailure({ cause: wrap(cause) }).message),
  ),
  // Each way the program of an agent can close, at each stage.
  ...stages.flatMap((wrap) =>
    exits.map((exit) => makeProviderFailure({ cause: wrap(exit) }).message),
  ),
];

const adapterMessages = () =>
  [
    new ProviderAdapter.ProviderAdapterCapabilitiesError(ids),
    new ProviderAdapter.ProviderAdapterOpenSessionError(ids),
    new ProviderAdapter.ProviderAdapterCloseSessionError(ids),
    new ProviderAdapter.ProviderAdapterResumeThreadError(ids),
    new ProviderAdapter.ProviderResumeUnsupportedError(ids),
    new ProviderAdapter.ProviderCompactionUnsupportedError(ids),
    new ProviderAdapter.ProviderAdapterEnsureThreadError(ids),
    new ProviderAdapter.ProviderAdapterReadThreadSnapshotError(ids),
    new ProviderAdapter.ProviderAdapterRollbackThreadError(ids),
    new ProviderAdapter.ProviderAdapterForkThreadError(ids),
    new ProviderAdapter.ProviderAdapterTurnStartError(ids),
    new ProviderAdapter.ProviderAdapterSteerRunUnsupportedError(ids),
    new ProviderAdapter.ProviderAdapterSteerRunError(ids),
    new ProviderAdapter.ProviderAdapterInterruptError(ids),
    new ProviderAdapter.ProviderAdapterInterruptTimeoutError({ ...ids, timeoutMs: 5000 }),
    new ProviderAdapter.ProviderAdapterRuntimeRequestResponseError({ driver, requestId }),
    new ProviderAdapter.ProviderAdapterEventStreamError(ids),
    new ProviderAdapter.ProviderAdapterProtocolError({ driver, detail: "x" }),
    new ProviderAdapter.ProviderAdapterSessionStoppedError(ids),
  ].map((error) => error.message);

const setupMessages = () => {
  const instance = { driver, instanceId: ProviderInstanceId.make("codex_work"), detail: "x" };
  return [
    new ProviderDriverError(instance),
    new ProviderAdapterDriverCreateError(instance),
    new ProviderCredentialError({ operation: "get", cause: null }),
    new IdAllocatorV2AllocationError({ kind: "run" }),
    new ProviderCommandNotFoundError({
      binaryPath: "codex",
      exitCode: 127,
      stdoutLength: 0,
      stderrLength: 0,
    }),
    new ProviderProbeOutputLimitError({ stream: "stdout", maxBytes: 1024 }),
  ].map((error) => error.message);
};

/** The sign-in dialog shows these as they come. */
const mcpSignInMessages = () =>
  [
    ...Object.values(mcpSignInDetails),
    Claude.claudeSignInNotStarted,
    codexSignInNotFinished,
    codexSignInNotAccepted,
  ].map((detail) => detail("meta-ads"));

const agentMessages = () => [
  ...(["refusal", "max_tokens", "max_turn_requests"] as const).map(acpUnfinishedStopMessage),
  cursorSdkFailureMessage(new CursorAgentSdkRunnerError({ method: "Agent.send", cause: null })),
  claudeExit("process_exited_nonzero", "Claude Code process exited with code 1"),
  claudeExit("process_killed_by_signal", "Claude Code process terminated by signal SIGKILL"),
  ...[
    new Claude.ClaudeCodeRootRefusalError({ cause: null }),
    new Claude.ClaudeConversationNotFoundError({ cause: null }),
    new Claude.ClaudeBackgroundWorkBlocksQueryReplacementError(),
    new Claude.ClaudeAppendSystemPromptFileError({ path: "C:\\dev\\prompt.md" }),
    new Claude.ClaudeAppendSystemPromptMissingValueError({ flag: "--append-system-prompt" }),
    new Claude.ClaudeAppendSystemPromptMissingValueError({ flag: "--append-system-prompt-file" }),
    new ClaudeSettingsLaunchArgError({}),
    new ClaudeSettingsLaunchArgError({ path: "C:\\dev\\settings.json" }),
    new ClaudeAgentSdkQueryRunnerError({ method: "query", cause: null }),
  ].map((error) => error.message),
  ...[
    "api_error",
    "malformed_tool_use_exhausted",
    "budget_exhausted",
    "structured_output_retry_exhausted",
    "tool_deferred_unavailable",
    "turn_setup_failed",
    "blocking_limit",
    "rapid_refill_breaker",
    "prompt_too_long",
    "image_error",
    "model_error",
  ].map((reason) => claudeResult(reason)),
  claudeResult("api_error", 429),
  claudeResult("api_error", 529),
  ...[
    "authentication_failed",
    "oauth_org_not_allowed",
    "account_on_hold",
    "verification_required",
    "billing_error",
    "rate_limit",
    "overloaded",
    "invalid_request",
    "model_not_found",
    "server_error",
    "unknown",
    "max_output_tokens",
    "cloud_credential_error",
  ].map(
    (error) =>
      Claude.providerFailureFromApiRetry({
        type: "system",
        subtype: "api_retry",
        error,
        error_status: null,
      } as unknown as SDKAPIRetryMessage).message,
  ),
];

const downloadMessages = () =>
  (["claude", "cursor"] as const).flatMap((sdk) => [
    providerSdkPreparing(sdk),
    ...(["offline", "certificate", "server", "verification", "disk", "missing"] as const).map(
      (reason) => new ProviderSdkError({ sdk, reason, code: "503" }).message,
    ),
  ]);

const projectMessages = () => {
  const projectId = ProjectId.make("project:1");
  const root = { workspaceRoot: "x", normalizedWorkspaceRoot: "C:\\Users\\dev\\notas.txt" };
  const denied = PlatformError.systemError({
    _tag: "PermissionDenied",
    module: "FileSystem",
    method: "stat",
  });
  const folder = [
    new WorkspacePaths.WorkspaceRootNotExistsError(root),
    new WorkspacePaths.WorkspaceRootNotDirectoryError(root),
    new WorkspacePaths.WorkspaceRootCreateFailedError({ ...root, cause: null }),
    new WorkspacePaths.WorkspaceRootCreateFailedError({ ...root, cause: denied }),
    new WorkspacePaths.WorkspaceRootStatFailedError({
      ...root,
      phase: "validate-existing",
      cause: null,
    }),
  ].map(
    (cause) =>
      new ProjectOperationError({ operation: "normalize-workspace", workspaceRoot: "x", cause }),
  );
  return [
    ...[
      ...folder,
      new ProjectNotFoundError({ projectId }),
      new ProjectConflictError({
        projectId,
        workspaceRoot: root.normalizedWorkspaceRoot,
        conflictingProjectId: ProjectId.make("project:2"),
      }),
    ].map((error) => projectMutationFailureMessage("project.create", error)),
    ...(["project.create", "project.update", "project.delete"] as const).map((type) =>
      projectMutationFailureMessage(type, { commandId: CommandId.make("command:1") }),
    ),
    new GitPullRequestMaterializationError({
      cwd: "C:\\Users\\dev",
      pullRequestNumber: 7,
      headRepository: null,
      headBranch: "arranjo",
      localBranch: "arranjo-7",
      cause: null,
    }).message,
    "Could not open this old chat. Try again.",
    "Joca Studio could not do that. Try again.",
    "Could not save the file. Try again.",
    "Could not prepare the Codex folder. Try again.",
    "Could not start the agent session. Try again.",
    "Could not read the project folder to review it. Try again.",
    "Could not read this project's Git data. Try again.",
  ];
};

/** Every advisory a version too old can get, from the functions that write them. */
const versionMessages = () => {
  const policy = (status: "broken" | "unsupported" | "graceful", recommended: boolean) => [
    {
      driver: "codex",
      t3CodeRange: ">=0.0.0",
      ...(recommended ? { recommendedRange: ">=0.159.0" } : {}),
      ranges: [{ range: ">=0.0.0", status }],
    },
  ];
  const snapshot = {
    enabled: true,
    installed: true,
    driver,
    version: "0.100.0",
    versionAdvisory: { latestVersion: "0.100.0", updateCommand: "brew upgrade codex" },
  } as unknown as ServerProvider;
  const advisories = (["broken", "unsupported", "graceful"] as const).flatMap((status) =>
    [true, false].map(
      (recommended) =>
        applyProviderCompatibility(snapshot, policy(status, recommended), undefined)
          .compatibilityAdvisory,
    ),
  );
  return [
    ...advisories.map((advisory) => advisory?.message),
    brokenRuntimeError({
      instanceId: ProviderInstanceId.make("codex"),
      name: "Codex",
      version: "0.100.0",
      advisory: advisories[0],
    })?.message,
    "The latest provider version is incompatible with this Joca Studio release. Review provider settings.",
    "Antigravity 1.4.0 no longer works with this Joca Studio release. Update it in Antigravity setup.",
    "Antigravity 1.4.0 predates the Antigravity CLI and no longer works with this Joca Studio release. Update it in Antigravity setup.",
    "Antigravity 1.5.0 only serves allowlisted editors, not Joca Studio. Update it in Antigravity setup to 1.5.6 or newer, then retry.",
    "Antigravity 1.5.0 only serves allowlisted editors, not Joca Studio. Update the Antigravity executable at C:\\agy.exe to 1.5.6 or newer, then retry.",
  ];
};

// Why the vault and its payments refuse something; the screens show the sentence as it comes.
const vaultMessages = () => [
  "The item does not exist.",
  "An item cannot change its kind.",
  "Too many saved items.",
  "Give it a name of up to 80 characters.",
  "Fill in at least one field, up to 300 characters each.",
  "That is not a setup key nor an otpauth link.",
  "The value is empty or too long.",
  "Manage cards and devices on the vault machine.",
  "The vault does not open with this machine's key. Nothing was overwritten.",
  "The vault is moving to another machine. Try again soon.",
  "This server cannot reach linked environments.",
  "Could not read the linked environments.",
  "Unknown linked environment.",
  "That machine cannot answer right now. Try again.",
  "Move the vault, so what is in it goes along.",
  "That machine is choosing too, or already uses this one's vault. Check it there.",
  "The vault is on that machine. Move it from there.",
  "Not an http(s) origin.",
  "The entry does not exist.",
  "The key of the vault machine's own backups stays there.",
  "That entry is no longer in the list.",
  "Unknown card.",
  "Too many saved cards.",
  "The card changed after the request.",
  "Too many devices waiting for authorisation.",
  "Unknown device request.",
  "This device request was already decided.",
  "This device request expired.",
  "Authorise phones from this computer's desktop app, with biometrics.",
  "This computer's key comes from its desktop app.",
  "Unknown device.",
  "That phrase is no longer waiting. Create a new one.",
  "Those are not the words at those positions.",
  "This machine is not waiting for that vault.",
  "The vault that arrived does not open.",
  "This is not the vault that was agreed.",
  "The vault is already moving.",
  "The vault is not on this machine.",
  "This is not the vault you confirmed.",
  "The vault is too large to move over the link.",
  "That machine's key is not valid.",
  "That machine gave up. The vault stays here.",
  "That move already ended.",
  "The other machine did not answer, so it is not known which one has the vault.",
  "Unknown payment.",
  "This payment request expired.",
  "This payment was already decided.",
  "Approve in the desktop app or on the phone, with biometrics.",
];

// The vendor installer's results (`VendorCliInstallation.ts`).
const installMessages = () => [
  "Could not download the Claude Code installer. Check your internet connection, then try again.",
  "The Claude Code installer finished, but Joca Studio cannot find the CLI.",
  "The Codex CLI was installed but does not start.",
  "The Codex installer failed (exit code 3).",
  "The Antigravity installer took too long and was stopped.",
  "Could not run the Claude Code installer.",
  "Another Claude Code install is running on this computer. Try again when it finishes.",
  "Installation cancelled.",
];

describe("errors from the computer, on the screens in Portuguese", () => {
  it.each([
    ["a failed turn", failureMessages],
    ["the connection to an agent", adapterMessages],
    ["the setup of an agent", setupMessages],
    ["each agent", agentMessages],
    ["an agent still downloading", downloadMessages],
    ["a project that failed to change", projectMessages],
    ["a version too old", versionMessages],
    ["an install", installMessages],
    ["a vault refusal", vaultMessages],
    ["an MCP sign-in", mcpSignInMessages],
  ])("has no English left in %s", (_, compose) => {
    const english = compose().flatMap((message) => {
      expect(message).toEqual(expect.any(String));
      return shown
        .map((translate) => translate(message!))
        .filter((text) => text === message || ENGLISH.test(text))
        .map((text) => `${message} → ${text}`);
    });
    expect([...new Set(english)]).toEqual([]);
  });

  it("keeps the reason a program wrote", () => {
    const failure = new CursorAgentSdkRunnerError({
      method: "Agent.send",
      cause: new Error("socket hang up"),
    });
    for (const translate of shown) {
      expect(translate(cursorSdkFailureMessage(failure))).toContain("socket hang up");
    }
  });

  it("fills a typed value when the text stays in English, as on an English phone", () => {
    const pattern = "Failed to roll back {0:agente} provider thread {1:id}.";
    const english = criarTradutor(jocaTextoDaMarca, [
      { exatas: {}, padroes: { [pattern]: pattern } },
    ]);
    expect(english("Failed to roll back codex provider thread t:1.")).toBe(
      "Failed to roll back codex provider chat t:1.",
    );
  });

  it("only takes an agent's name and an id as the values of an adapter error", () => {
    for (const text of [
      "Failed to open the database provider session file.",
      "Failed to resume codex provider thread ses_1. Cause: spawn codex ENOENT.",
    ]) {
      for (const translate of shown) expect(translate(text)).toBe(text);
    }
    for (const name of Object.values(PROVIDER_DISPLAY_NAMES)) {
      expect(web(`No running ${name} session owns this thread.`)).not.toBeNull();
    }
  });
});
