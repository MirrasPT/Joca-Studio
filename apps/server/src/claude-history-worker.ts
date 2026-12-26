import { runClaudeHistoryWorker } from "./claudeHistoryWorker.ts";

const [method, sessionId, rawOptions, sdkDirectory] = process.argv.slice(2);
await runClaudeHistoryWorker(method, sessionId, rawOptions, sdkDirectory);
