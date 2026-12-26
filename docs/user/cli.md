# CLI reference (`joca-studio`)

The `joca-studio` command runs and manages Joca Studio servers, background services, remote access, threads, workflows, and diagnostics. Run `joca-studio --help` or `joca-studio <command> --help` for full flags.

The desktop app bundles `joca-studio`; see [Install Joca Studio](./install.md#command-line). On a server you build from source, the command is `t3`.

## Running and connecting

| Command                                    | Description                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `joca-studio [path]` / `joca-studio start` | Start a foreground server and open the web app (optionally in a project directory).                          |
| `joca-studio serve`                        | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`). |
| `joca-studio app [path]`                   | Open a directory as a project/thread in the running desktop app.                                             |
| `joca-studio up`                           | Open (`--lan`) or close (`--no-lan`) LAN access of an installed, up-to-date service. It cannot install one.  |
| `joca-studio status`                       | Show how other devices can reach this host (`--json`).                                                       |
| `joca-studio pair`                         | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                |

## Background service and updates

| Command                 | Description                                                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `joca-studio service`   | Manage the background service (`status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `joca-studio uninstall` | Remove the launcher, background service, and downloaded versions (keeps `~/.joca-studio/userdata` and `service.env`).                    |

## Threads, projects, and workflows

| Command                | Description                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `joca-studio thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-t3-thread). |
| `joca-studio project`  | Manage projects on the host (e.g. `joca-studio project add <path> --track <folder>`).                                                                                                                                      |
| `joca-studio workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                     |

## Environments, auth, themes, and policy

| Command                   | Description                                                                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `joca-studio environment` | Name this environment on every device (`joca-studio environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `joca-studio auth`        | Manage pairing codes and sessions (`pairing create`, `session list/revoke/issue`).                                                                                                             |
| `joca-studio theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                            |
| `joca-studio policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                                      |

## Diagnostics and maintenance

| Command                     | Description                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `joca-studio doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `joca-studio browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `joca-studio browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `joca-studio trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `joca-studio triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Joca Studio triage playbook.           |
