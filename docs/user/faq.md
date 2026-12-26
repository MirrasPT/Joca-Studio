# FAQ

## Is Joca Studio a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Joca Studio drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Why use Joca Studio instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `joca-studio serve --lan` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from an Android phone.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Joca Studio with my Claude Code subscription?

Yes.

## How much does Joca Studio cost?

Nothing. You pay your own model/agent providers.

## Can I fork or redistribute Joca Studio?

Yes, for the source code, under the [MIT License](../../LICENSE). Names and logos are not part of it: see [TRADEMARK.md](../../TRADEMARK.md).

## How do I use Joca Studio remotely?

Your agents run wherever the Joca Studio server runs (desktop, server, or VPS). Run `joca-studio serve --lan` on that machine and connect over LAN, Tailscale, or SSH. See [Remote access](./remote-access.md).

## How do I use Joca Studio on my phone?

Install the Android app from the [latest release](https://github.com/MirrasPT/Joca-Studio/releases/latest) and connect it to your computer with a pairing link. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Will I get banned for using my subscription?

No. Joca Studio stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

Joca Studio intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Joca Studio can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Joca Studio support local models?

No. Joca Studio focuses on frontier coding agents.

## Does my code go anywhere besides my provider?

No. Code and prompts go directly from your machine to your chosen provider.

No usage data is sent unless the host sets `T3CODE_TELEMETRY_HOST` to a receiver; there is none by default. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on Android and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `joca-studio` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
