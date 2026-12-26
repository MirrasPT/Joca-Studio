import { GitCommandError } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const isGitCommandError = Schema.is(GitCommandError);

// Toasts clamp to a line or a few, so a Git failure shows its detail and reason
// rather than the message's internal operation and cwd prefix.
export function gitCommandErrorDetail(
  error: unknown,
  translate = (detail: string) => detail,
): string | null {
  if (!isGitCommandError(error)) return null;
  const detail = translate(error.detail);
  return error.reason === undefined ? detail : `${detail} (${error.reason})`;
}
