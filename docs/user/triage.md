# Triage an issue

Let your own coding agent investigate a Joca Studio problem—reading local logs/state, inspecting the source for your installed version, checking known issues, and helping draft a GitHub issue. The agent asks before applying fixes, and posts nothing until you have read the whole text and said yes.

The source comes from the Joca Studio repository, at the release tag of your version. When there is none, the agent works from logs alone and says so.

Run it in a terminal on the computer that runs your agents:

```sh
joca-studio triage
# Or choose a specific CLI agent and model:
joca-studio triage --agent codex --model <model-id>
joca-studio triage --agent antigravity
```

Do not use `npx t3`: it downloads the original T3 Code, not Joca Studio.

Supports Claude Code, Codex, and standalone Antigravity (`agy` on `PATH` with its own sign-in; Joca Studio's managed ACP runtime does not include the standalone terminal CLI).
