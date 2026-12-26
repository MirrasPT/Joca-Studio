/**
 * The net under JOCA's PreToolUse hooks. Claude Code runs the command when a hook callback throws,
 * answers nothing or answers badly (checked on 2.1.354); only its own timeout refuses it. Not
 * `onFailure: "block"`: the SDK ends every session on a Claude Code too old to know it.
 */
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { MOTIVO_SEM_LEITURA } from "../../../permissoes/frases.ts";

/** For reading a call. No «sim» is waited for in the hook: a call that needs one is refused. */
const PRAZO = "60 seconds";

const RECUSA = {
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: MOTIVO_SEM_LEITURA,
  },
} as const;

export const recusaSeFalhar =
  (hook: HookCallback): HookCallback =>
  (input, toolUseId, options) => {
    if (input.hook_event_name !== "PreToolUse") return hook(input, toolUseId, options);
    return Effect.runPromise(
      Effect.tryPromise({ try: () => hook(input, toolUseId, options), catch: () => null }).pipe(
        Effect.timeoutOption(PRAZO),
        Effect.map(Option.getOrUndefined),
        Effect.catchCause(() => Effect.undefined),
        Effect.map((saida) => (typeof saida === "object" && saida !== null ? saida : RECUSA)),
      ),
    );
  };
