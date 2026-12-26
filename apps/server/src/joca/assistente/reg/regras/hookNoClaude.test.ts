// JOCA: REG — o hook PreToolUse das regras entra nas opções do Claude só quando existe.
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";

import * as ClaudeAdapter from "../../../../orchestration-v2/Adapters/ClaudeAdapter.ts";

const base = {
  modelSelection: {
    instanceId: ProviderInstanceId.make(ClaudeAdapter.CLAUDE_PROVIDER),
    model: "claude-sonnet-4-6",
  },
  nativeThreadId: "joca-reg-thread",
  resume: false,
  cwd: "/workspace",
  permissionMode: "bypassPermissions",
} as const;

const onStop: HookCallback = () => Promise.resolve({});
const onPreToolUse: HookCallback = () => Promise.resolve({});

describe("makeClaudeQueryOptions with JOCA's rules", () => {
  it("puts the rules hook in PreToolUse, next to Stop", () => {
    const options = ClaudeAdapter.makeClaudeQueryOptions({ ...base, onStop, onPreToolUse });
    assert.deepStrictEqual(options.hooks, {
      Stop: [{ hooks: [onStop] }],
      PreToolUse: [{ hooks: [onPreToolUse] }],
    });
    assert.deepStrictEqual(ClaudeAdapter.makeClaudeQueryOptions({ ...base, onPreToolUse }).hooks, {
      PreToolUse: [{ hooks: [onPreToolUse] }],
    });
  });

  it("hears the end of every command, also one that failed or was refused", () => {
    const onPostToolUse: HookCallback = () => Promise.resolve({});
    const { hooks } = ClaudeAdapter.makeClaudeQueryOptions({ ...base, onPostToolUse });
    for (const evento of ["PostToolUse", "PostToolUseFailure", "PermissionDenied"] as const) {
      assert.deepEqual(hooks?.[evento]?.at(-1), {
        matcher: "Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit",
        hooks: [onPostToolUse],
      });
    }
  });

  it("leaves the options as T3 builds them without it", () => {
    assert.deepStrictEqual(ClaudeAdapter.makeClaudeQueryOptions({ ...base, onStop }).hooks, {
      Stop: [{ hooks: [onStop] }],
    });
    assert.isUndefined(ClaudeAdapter.makeClaudeQueryOptions(base).hooks);
  });
});
