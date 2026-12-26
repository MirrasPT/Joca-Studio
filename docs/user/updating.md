# Updating Joca Studio

Joca Studio clients and servers can run on different machines and must share a compatible orchestration protocol. When a server or provider is behind, the sidebar update button and **Settings → Environments** handle updates.

## Update everything at once

New versions come from the [public releases](https://github.com/MirrasPT/Joca-Studio/releases/latest). The desktop app looks shortly after it opens and every few hours, downloads a new version in the background, and installs it when you choose **Update and restart**. It copies your data to `~/.joca-studio-copias/` first. Set `T3CODE_DISABLE_AUTO_UPDATE` to turn updates off.

Click the **Update** button at the bottom of the sidebar (web or desktop) to update outdated providers, behind servers, and the desktop app in one step.

- Hover to preview what will update; click while running to view per-machine progress or retry failures.
- Confirmation dialogs show which machines are skipped (offline or manual-only) and how many active threads will pause/resume.
- Choose **Later** on the desktop restart countdown to restart when ready.

## Continue threads after restarts

**Settings → Maintenance → Continue threads after restarts** is enabled by default. After an update, crash, or reboot (once Joca Studio starts again), supported active threads automatically resume—and threads waiting on subagents or monitors are woken and notified that background work stopped.

- Threads waiting for your approval/answer/secret—or archived, snoozed, or settled—are not auto-resumed.
- After 3 consecutive crash recoveries of an unfinished turn, the thread waits for your next message.
- Updating from V1? Read [Threads from older versions](./thread-migration.md).

## Update a connected server manually

| Situation                                   | Action                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Desktop server                              | Click **Update server** in **Settings → Environments** (the desktop app relaunches by itself). |
| Background service or `joca-studio` command | Install the new Joca Studio on that host. The command comes with the desktop app.              |

Do not use `npx t3` or a package manager's `t3code`: they install the original T3 Code, not Joca Studio.

## Update providers

Open **Settings → Providers** and click **Update now** on individual providers or **Update all** across connected environments. Running chats keep using their current CLI until they end; new sessions and model catalogs refresh automatically. (Provider update checks in **Settings → Maintenance** must be enabled to fetch model catalog updates.)

Turn on **Automatically update provider CLIs** in **Settings → Providers → Advanced** to install compatible updates per environment when no agent is working or waiting for your approval. A new release is installed once it has been out for a day, and a failed update is retried once a day later (requires provider update checks).

## Mobile updates

- Update connected environments and providers from **Settings → Environments** on mobile.
- On Android, the app looks for a new release and asks before it installs it. The first time, allow it to install unknown apps.

## Troubleshooting

- **Version mismatch**: Update whichever side (app or server) the connection notice names.
- **Failed update**: Retry once; confirm you updated the host machine (not just the client) and that only one server owns the Joca Studio data folder.
- **Update refused: follow the refusal's steps on the server machine**: A background service last started by an older version may roll an update back when its database upgrade takes long. After an earlier timeout, or with a large database, the server refuses the update from the app and keeps running. Update on the host once instead, in a terminal outside Joca Studio, since stopping the service closes Joca Studio's terminals. It has no time limit but makes no backup, and the server is down until the upgrade ends. On Linux:
  1. Stop the service: `systemctl --user stop t3code`.
  2. Copy the database file that the message names, with any `-wal` and `-shm` files beside it. For the default data folder: `mkdir -m 700 ~/joca-backup && cp ~/.joca-studio/userdata/statev2.sqlite* ~/joca-backup/`. Versions before 0.1.0 use `state.sqlite` instead of `statev2.sqlite`.
  3. Install a new Joca Studio build and start it. The service finishes the upgrade; follow "Upgrading database (N of M)" in `userdata/logs/boot-service.log` in that data folder. If the upgrade is interrupted, finished steps are kept and only the interrupted one starts over.
- **Desktop won't start?** If the recovery window reports an incompatible migration history, use the build that last wrote to the database or install a compatible update. Select **Update** if available or **Copy details** for a bug report.
