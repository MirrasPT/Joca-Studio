# Install Joca Studio

Joca Studio runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install Joca Studio on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Joca Studio first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

The desktop app bundles the `joca-studio` command (see [The `joca-studio` command](#the-joca-studio-command)). Releases carry no standalone download: a server you build from source calls the command `t3`.

| Task                          | Command                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| Start server and open web app | `joca-studio` (or `joca-studio ./my-project`)                                            |
| Start server without browser  | `joca-studio serve`                                                                      |
| Set up remote access          | `joca-studio serve --lan`, then `joca-studio pair` ([Remote access](./remote-access.md)) |
| Reclaim database space        | `joca-studio doctor` ([Details](./background-service.md#reclaim-database-space))         |
| Uninstall                     | `joca-studio uninstall`                                                                  |

If `joca-studio` reports a server is already running, connect with `joca-studio pair` or pass a separate `--base-dir`. Run `joca-studio --help` for all commands.

## Desktop app

Get the installer for macOS, Windows, or Linux from the [latest release](https://github.com/MirrasPT/Joca-Studio/releases/latest). Package managers carry the original T3 Code, not Joca Studio.

- **Ubuntu and Debian**: Install the `.deb` package. Joca Studio asks for your password when it installs an update.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Joca-Studio-*.AppImage && ./Joca-Studio-*.AppImage`). Extracted copies cannot update themselves. If you already extracted the app, point your shortcut to the original AppImage. On Ubuntu or Debian, you can also install the `.deb` and use its launcher.

### The `joca-studio` command

The desktop app bundles `joca-studio` and sets it up on first launch. Open a new terminal to use it. If your terminal cannot find it (on macOS or Linux, when `~/.local/bin` is not on your `PATH`), run the launcher directly with the same arguments, for example `~/.joca-studio/bin/t3 pair`, or `%USERPROFILE%\.joca-studio\bin\joca-studio.cmd pair` on Windows.

- **Open a folder in the running desktop app**: Run `joca-studio app` (or `joca-studio app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Machines and phone → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Joca Studio manages its own server runtime inside WSL automatically. With **WSL only** on, the app's command installs inside that distro as `t3`, where it uses the same server and data as the app.

## Mobile app

On Android, install the `.apk` from the [latest release](https://github.com/MirrasPT/Joca-Studio/releases/latest). There is no iPhone app to install yet. The mobile app connects to a server on another machine via [remote access](./remote-access.md).

- If the mobile app crashes on launch, open **Settings → Diagnostics** on the next launch to copy recent startup crash reports.

## Providers

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Joca Studio's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 joca-studio serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Joca Studio works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Joca Studio](./updating.md): keep apps, servers, and providers up to date.
