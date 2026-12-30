# Joca Studio

[Ler em português](README.md)

Joca Studio is an app for working with AI agents on your own computer. You talk to them by text or by voice, they work in your folders and your accounts, and they ask before doing anything that can't be undone.

> **Beta version.** The app may have bugs. If you find one, [tell us](https://github.com/MirrasPT/Joca-Studio/issues).

![A chat next to the changes it made to a file](docs/imagens/en/chat-and-changes.png)

_The images use example data._

## Contents

- [Who it is for](#who-it-is-for)
- [What you can do](#what-you-can-do)
- [Requirements](#requirements)
- [Installing](#installing)
- [First steps](#first-steps)
- [Updating](#updating)
- [Security and privacy](#security-and-privacy)
- [Running and building from source](#running-and-building-from-source)
- [Common problems](#common-problems)
- [Reporting a bug](#reporting-a-bug)
- [Licence](#licence)

## Who it is for

For people who already use Claude, Codex or another AI agent and want to:

- keep conversations and projects in one place, instead of spread across terminals and tabs;
- leave work running and be called only when a decision is needed;
- have assistants with a set job that remember what they did;
- reach the same work from another computer or from their phone;
- keep passwords and keys somewhere agents can use them without seeing them.

The app does not sell artificial intelligence. It uses the accounts and plans you already have with those services. One computer is enough: you don't need a server or anything running 24 hours a day.

It is available in English and European Portuguese.

## What you can do

### Chats and projects

A **project** is a folder on your computer. A **chat** is a conversation with an agent about that project, or about anything you like.

- You pick the agent and model for each chat, and can switch halfway through.
- You see what each reply changed in your files.
- The conversation shows images, video, sound, interactive pages and document previews.
- A terminal, a browser and a file explorer are built into the app.
- **Professionalize** turns a request said your own way into a clear technical one, and shows you the terms. Your own words are kept, and if the translation is slow or fails, what you wrote is sent.
- A chat can launch **bots**: small chats that handle one part of the job. They live inside the chat that launched them, and you can turn one into a main chat.

It works with Claude Code, Codex, Antigravity, Cursor, Grok Build, OpenCode, Pi, Kiro, Muse Code, fx and agents that support ACP (Agent Client Protocol).

### Assistants

An **assistant** is created by you, with a name, picture, voice and job. It is for work that never ends, such as looking after your week or gathering what is worth reading on a subject.

- Each one has a permanent conversation, a working folder, its own memory and its instructions.
- You can give it skills (instruction sheets) and choose its model.
- It reads, creates and edits files in its working folder, and launches bots for bigger jobs.
- The app starts with none. The setup guide suggests two examples, or you write your own.

![An assistant's page, with its name, picture and instructions](docs/imagens/en/assistant.png)

### Voice

- **Dictation:** you record the message and it is transcribed on your computer. You can record the next one without waiting for the previous one.
- **Dictate into any program:** with Ctrl+Space (you can change the keys) you speak, and the text is pasted where you were typing. If it can't be pasted, it is left on the clipboard.
- **Voice conversation:** you talk and listen hands-free, using the computer's own voice, with no internet once it is downloaded.

### Showing your screen

You record your screen while you explain. The app matches each sentence to the picture of the moment you pointed at, and hands it all to the chat after you send it. Nothing is sent on its own.

If you have Gemini connected, it helps choose the moments, and for that the video goes to Google. See [Security and privacy](#security-and-privacy).

### Routines and alarms

They belong to an assistant. A **routine** repeats; an **alarm** rings once.

- They can write in the assistant's chat, or put a bot to work and deliver only the result.
- If the computer is off at the set time, they don't run behind your back: they ask **Run it now?** when you return.
- Closing the window does not stop the work. The app stays next to the clock. Under **Closing the window** you can choose **Close everything**.

### Controlling your computer

An agent can use programs on your computer, behind other windows or with you on the same screen. Each program asks for permission the first time, and there is a **Stop** button with a shortcut (Ctrl+Alt+Shift+Esc). It uses Cua Driver, a separate program the app installs.

### The assistants' computer

A separate Linux computer, inside your machine, where each assistant has its own screen and browser. You can watch the screens, take over the mouse and keyboard, and hand them back. Assistants only see the folders you share, and buying, deleting, sending and publishing need your "yes".

### Permissions

An assistant starts with no permissions and asks for them as it needs them. You answer in the chat: **Just this once**, **From now on** or no. "From now on" applies to that assistant only, and you can take it back whenever you like. A **Stop everything** button halts your assistants, their bots and all routines (your own chats keep going), and there is a list of what each one did on its own.

Permissions have limits you should read about in [Security and privacy](#security-and-privacy).

### Vault

It keeps passwords, two-step codes, PINs, API keys, personal details and cards.

- Assistants fill them in on the app's browser, only on the sites you choose, without seeing the value.
- You can import what you already have in your browser or another password manager.
- The vault lives on one machine, which you choose. The others read it over an encrypted connection. If that machine is off, there are no passwords until it is back.

### Backups

Once you choose a destination and create the recovery phrase, the app makes an encrypted copy every day, to a folder (another disk, a Google Drive folder) or to another machine of yours. It holds the vault, the conversations and the assistants. **It does not hold your project files**: keep those on GitHub or somewhere else.

It only opens with the **recovery phrase**, 12 words, created in the desktop app. Without it nobody can open the copy. Keep it on paper.

As with any backup, try restoring it once before you need it.

### Several machines

You can connect other computers or a Linux server (installed from source) and see all their chats in one place. They connect with a single-use code, over your home network, over Tailscale (a private network) or over SSH. To reach them from outside, follow **Machines and phone → Outside home → Show the steps**.

### Phone

The Android app shows the chats and assistants on your machines, and lets you reply, approve requests and record messages. The work runs on the computer, so it has to be on.

Notifications with the app closed need a separate setup. Without it, they arrive while the app is open.

### Memory, skills, connections and usage

- **Memory:** the app keeps what agents should know about you, about each project, and what each assistant noted down. You can read it, correct it and delete it. For passwords and keys use the vault, not the memory.
- **Skills:** one page to turn skills on and off and add new ones, from a link or a folder.
- **GitHub:** connect your account and agents save and upload the work. They ask you before touching the main branch, publishing or deleting.
- **Other services:** add MCP servers (tools for agents) and Google accounts with one click.
- **How much you spend:** see where usage went, pick a fast model for small tasks, set a monthly cap on anything paid separately, and put a brake on routines.

## Requirements

|                              |                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------- |
| Computer                     | Windows (x64), Mac with Apple silicon, or Linux x64 (Ubuntu 24.04 or newer)     |
| Phone (optional)             | Android (arm64)                                                                 |
| Required                     | At least one AI agent installed and signed in, for example Claude Code or Codex |
| For the assistants' computer | Windows with WSL 2, or Linux; 4.5 GB of free memory to open a screen            |
| Optional                     | A GitHub account, Tailscale, a Gemini key                                       |

What you spend on those AI services is charged by them, according to your plan.

## Installing

Download the installer from the [releases page](https://github.com/MirrasPT/Joca-Studio/releases) of this repository.

The app is not signed by Apple or Microsoft, so your system warns that it doesn't know it. Install it only from this repository.

### Windows

1. Open `Joca-Studio-<version>-win-x64.exe`.
2. If the SmartScreen warning appears, click **More info** and then **Run anyway**.

### Mac

1. Open `Joca-Studio-<version>-mac-arm64.dmg` and drag **Joca Studio** into Applications.
2. Open the app. If your Mac refuses, go to **System Settings → Privacy & Security** and click **Open Anyway**.
3. If it still won't open, run this in Terminal:

   ```sh
   xattr -dr com.apple.quarantine "/Applications/Joca Studio.app"
   codesign --force --deep --sign - "/Applications/Joca Studio.app"
   ```

These two commands remove the system's block on the app. Use them only on the file you downloaded from here.

### Linux

- Ubuntu or Debian: `sudo apt install ./Joca-Studio-<version>-linux-amd64.deb`
- Other distributions: `chmod +x Joca-Studio-x86_64.AppImage` and open the file.

### Android

Download `Joca-Studio-<version>-android-arm64.apk` on your phone and open it. Android asks you to allow **Install unknown apps**.

## First steps

The first time, a short guide opens. You can skip any step and come back to it under **Settings → General**.

![The first step of the setup guide](docs/imagens/en/first-run.png)

1. **Get to know the app:** what assistants, chats and bots are.
2. **Connect the intelligence:** the app looks for the agents you already have. This is the only step without which nothing replies.
3. **Connect your accounts**, the ones you want.
4. **Add tools.**
5. **Create the vault** and save the recovery phrase.
6. **Bring your projects**, choosing folders you already have.
7. **Create your first assistant.**
8. **Try it out.**

If you are coming from another computer and have a backup, click **I already have a backup**.

To connect your phone:

1. On the computer, open **Settings → Machines and phone → Sharing & access**.
2. Turn on **Network access**.
3. Under **Authorized clients**, choose **Create link**.
4. On the phone, on the same Wi-Fi network, tap **Connect to my computer** and scan the code.

The connection address and code are as good as a password. Don't share them.

## Updating

- **Windows and Mac:** the app checks for new versions by itself, downloads them and shows **Update and restart**. Before installing, it copies your data to the `.joca-studio-copias` folder in your home folder.
- **Linux:** it also updates from the app. The `.deb` asks for your password.
- **Android:** the app asks whether you want to update. It checks the package before handing it to Android.

New versions are released in this repository. A database upgrade can't be undone: to go back to an earlier version you also need the data from that time.

## Security and privacy

### What stays on your machine

- Your data (projects, chats, settings, service keys) lives in `.joca-studio`, in your home folder.
- The vault is encrypted (AES-256-GCM). In the desktop app, the key is protected by the system's keychain. On a server with no screen, the key is a file only your account can read: anyone with access to that account's files can open the vault.
- Dictation transcribed on the computer and the computer's own voice send no sound out.
- Telemetry (usage data) is off by default.

### What leaves, and where to

| What                                                                                                                                | Where to                                                        | When                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------- |
| Messages, files and images the agent reads                                                                                          | The AI service you chose (Anthropic, OpenAI, Google or another) | On every request                                         |
| Text to translate or tidy up, and window screenshots if you turn them on                                                            | The service of the model you chose for that                     | In the translator and in dictation clean-up              |
| Video without sound, the text of what you said, clicks, program and window name                                                     | Google                                                          | In screen recording, with Gemini connected               |
| Audio                                                                                                                               | The voice service you choose                                    | Only if you choose an online voice service               |
| Your project code                                                                                                                   | GitHub                                                          | When you connect the account and there is work to upload |
| Download requests (voice models, the pieces that connect to Claude and Cursor, Cua Driver, the system for the assistants' computer) | Hugging Face, npm, GitHub and Alpine Linux                      | The first time you use those features                    |
| Checking for new versions                                                                                                           | GitHub                                                          | When the app opens and every few hours                   |
| What you ask of other services (email, calendar, MCP servers)                                                                       | The services you connect                                        | When an agent uses them                                  |
| Notifications with the app closed, if you set them up                                                                               | Google                                                          | When there is a notification                             |

To keep screen recording entirely on the computer where the chat runs, choose **Always on this computer**.

Audio recorded on the phone is transcribed by one of your machines.

### What the app does to protect you

- An assistant and its bots ask permission before sending, publishing, deleting, paying or using new access. Deleting in temporary folders doesn't ask.
- Text that comes from outside (an email, a page, a file) can inform, but it grants no permission.
- Payments always ask, purchase by purchase, and approval requires Windows Hello or Touch ID.
- A login is only filled in on the site it belongs to.

### Limits you should know

- Permissions apply to assistants and to their bots and routines. A **regular chat** follows the permission mode you choose in it.
- With Claude, a terminal command the app doesn't recognise goes through without asking, for example a script of yours that publishes from inside.
- With Codex and Gemini, the app only stops what they themselves ask about.
- Commenting on or closing issues and pull requests in your own repositories does not ask. In other people's, it does.
- Pushing a working branch to a private repository of yours does not ask. Pushing to a public one always asks, because anyone can see what goes there.

No agent is infallible. Don't give it access to what you can't afford to lose.

## Running and building from source

### Set up

Install [Vite+](https://viteplus.dev/guide/) (the `vp` command), which uses the Node version and pnpm pinned by the project. On Windows, enable long paths when cloning:

```sh
git clone -c core.longpaths=true https://github.com/MirrasPT/Joca-Studio.git
cd Joca-Studio
vp i
```

Allow about 12 GB of free disk space. On a Windows PC, `vp i` took 11 minutes and building the installer another 10.

### Run in development

```sh
vp run dev --home-dir ../joca-data           # server and web interface
vp run dev:desktop --home-dir ../joca-data   # desktop app
```

Run one at a time. The folder after `--home-dir` holds the data of these test runs, apart from the installed app.

`vp run dev` prints a lot of lines. Look for the one starting with `pairingUrl` and open that address, which carries the code. The address without the code won't let you in. The first start compiles a small Rust component, which takes a few minutes.

### Build the installers

```sh
vp run dist:desktop:win:x64      # Windows
vp run dist:desktop:dmg:arm64    # Mac
vp run dist:desktop:linux        # Linux (AppImage)
```

The files land in `release/`, unsigned.

- **Windows:** you need Rust, Python 3 and the Visual Studio Build Tools (Desktop development with C++, Windows SDK and Spectre libraries).
- **Linux:** build on Linux, with Rust, C/C++ tools, `libsecret`, `pkg-config`, ImageMagick and the libraries Electron needs.

Details are in `docs/operations/00_development.md`.

### Before sending a change

```sh
vp run check:changed
vp test run <files>
```

### Folder layout

| Folder                    | What is in it                                          |
| ------------------------- | ------------------------------------------------------ |
| `apps/server`             | The server: agents, chats, assistants, vault, routines |
| `apps/web`                | The interface                                          |
| `apps/desktop`            | The desktop app (Electron)                             |
| `apps/mobile`             | The phone app (React Native)                           |
| `packages/contracts`      | What the server and the interfaces say to each other   |
| `packages/client-runtime` | Logic shared by web and phone                          |
| `packages/shared`         | Shared utilities                                       |
| `joca/`                   | Branding, translations and release scripts             |
| `docs/`                   | Documentation                                          |

The code for each feature is in a `joca/<area>` folder inside each app.

## Common problems

**Nothing replies in the chats.** No agent is connected. Go to **Settings → Intelligence** and check the agent is installed and signed in.

**Windows or Mac won't open the app.** See [Installing](#installing).

**The phone won't connect.** Check that the computer is on, that **Network access** is turned on and that both are on the same network. On Windows, allow the app through the firewall. Away from home you need Tailscale on both.

**No notifications on the phone with the app closed.** They need a separate setup. With the app open, they arrive whenever it is connected to the computer.

**Passwords don't show up.** The machine that holds the vault is off or unreachable.

**The dictation shortcut doesn't work.** Another program may be using those keys. Choose others in the settings.

**The transcription comes out in the wrong language.** Under **Settings → Voice and screen**, pick a model that understands your language.

**An update went wrong on Windows.** Close the app. Your earlier data is in `.joca-studio-copias`, in your home folder, and the `atualizacoes.log` file in that folder says what happened.

## Reporting a bug

1. In the app, go to **Settings → General** and click **Report a problem**. On the phone it is under **Settings → Advanced**.
2. Read the report and remove anything you don't want to show. Chat text, passwords and keys are not included. Nothing is sent on its own.
3. Save the file and open an **issue** in this repository, with what you did, what you expected and what happened.

Issues are public. Don't post passwords, keys or other people's data. For a security flaw, don't describe how to exploit it in a public issue: use GitHub's private security advisory, if the repository has it turned on.

## Licence

Code under the [MIT licence](LICENSE).

Joca Studio grew out of [T3 Code](https://github.com/pingdotgg/t3code), by T3 Tools Inc., also under the MIT licence.
