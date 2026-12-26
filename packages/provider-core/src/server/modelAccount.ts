import type { TurnTokenUsage } from "@t3tools/contracts";

export type ModelAccount = NonNullable<TurnTokenUsage["account"]>;

/** Provider ids that are a plan by themselves, however the person signs in to them. */
const PLAN_PROVIDER = /(?:^|-)(?:coding|token)-plan(?:-|$)/;
const PLAN_PROVIDERS: ReadonlySet<string> = new Set([
  "github-copilot",
  "kimi-coding",
  "kimi-for-coding",
  "openai-codex",
  "opencode-go",
]);
/** Signing in to these with an account uses a plan: Pi's subscriptions page, 2026-12-23. */
const ACCOUNT_IS_PLAN: ReadonlySet<string> = new Set(["openai", "meta", "xai"]);

const LOCAL_HOST = /^(?:localhost|127(?:\.\d+){3}|\[?::1\]?|0\.0\.0\.0)$/;

export function isLocalModelUrl(url: string | undefined): boolean {
  const host = url === undefined ? undefined : URL.parse(url)?.hostname;
  return host !== undefined && LOCAL_HOST.test(host);
}

/** What pays for a model, or undefined when what the provider says does not settle it. */
export function modelAccount(input: {
  readonly providerId: string;
  readonly signIn: "account" | "key" | undefined;
  readonly baseUrl?: string | undefined;
}): ModelAccount | undefined {
  if (isLocalModelUrl(input.baseUrl)) return "local";
  const id = input.providerId.toLowerCase();
  if (PLAN_PROVIDERS.has(id) || PLAN_PROVIDER.test(id)) return "plan";
  if (input.signIn === "key") return "key";
  return input.signIn === "account" && ACCOUNT_IS_PLAN.has(id) ? "plan" : undefined;
}
