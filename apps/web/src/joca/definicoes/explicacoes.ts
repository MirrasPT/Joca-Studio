// Joca Studio (U8): os textos do botão «i» das Definições, todos aqui para o dono os reescrever.
// Escrevem-se em inglês (a interface do T3 é inglesa); a tradução portuguesa de cada frase vai, igual
// palavra a palavra, para `joca/i18n/pt-PT.json` («exatas»). Mudar um texto aqui = mudar lá também.

export interface Explicacao {
  /** Título do balão e nome do botão para leitores de ecrã. */
  readonly pergunta: string;
  readonly resposta: string;
}

export const EXPLICACOES = {
  "/settings/keybindings": {
    pergunta: "What are keyboard shortcuts?",
    resposta:
      "Key combinations that do things without the mouse, like opening a new chat or starting dictation. Here you see all of them and can change any of them.",
  },
  "/settings/snap-shot": {
    pergunta: "What are SnapShots?",
    resposta:
      "A shortcut that takes a picture of another app’s window and adds it to the message you are writing, so the agent can see what you see. It can also include the text on that window.",
  },
  "/settings/devices": {
    pergunta: "What are emulators?",
    resposta:
      "Your emulator system: virtual iPhones (iOS simulators) and Android phones that you and your agents use to see and test an app as if it were on a real phone. Here you turn them on, let agents use them, and choose where they run. Linux and other virtual machines aren’t supported yet.",
  },
  "/settings/auto-settle": {
    pergunta: "What is auto-settle?",
    resposta:
      "Settling a chat marks it as done and moves it to the Settled list at the bottom of the sidebar. Here you choose if that happens on its own: when the chat’s pull request is merged, or after some days with no activity. Any new activity brings the chat back.",
  },
  "/settings/source-control": {
    pergunta: "What is source control?",
    resposta:
      "The connection to GitHub (or GitLab and similar sites), where the project’s code is kept. Here you add the accounts agents use, and choose how they write commits and pull requests and how they merge them.",
  },
  "/settings/worktrees": {
    pergunta: "What are worktrees?",
    resposta:
      "A worktree is a separate copy of the project folder, so each chat can change the code without mixing its work with other chats. Here you choose where those copies go, how they are named and when old ones are deleted.",
  },
  "/settings/diffs": {
    pergunta: "What are diffs and pull requests?",
    resposta:
      "A diff shows what changed in the code: added lines in green, removed lines in red. A pull request asks to add those changes to the main project. Here you choose how changes are shown and what opens first.",
  },
  snooze: {
    pergunta: "What is snooze?",
    resposta:
      "Snoozing hides a chat from the main list until a time you pick. At that time it comes back on its own, marked “Woke from snooze”, and you can wake it earlier. These are the times offered in the Snooze menu: change, add or remove them.",
  },
  notifications: {
    pergunta: "What are notifications?",
    resposta:
      "Alerts that a chat finished, failed or needs your answer. They can come as system alerts, as a sound, or as a small message inside the app. Change this if you miss chats that need you, or if the alerts get in the way.",
  },
  sidebar: {
    pergunta: "What are the sidebar options?",
    resposta:
      "The sidebar is the column with your projects and chats. Here you choose how projects are grouped and ordered, if chats that are working move to a separate Working section, and if chats are grouped into project folders.",
  },
  confirmations: {
    pergunta: "What are confirmations?",
    resposta:
      "Questions the app asks before something you might regret, like deleting or archiving a chat, closing a terminal that is still running or quitting the app. Turn them off only for actions you never do by mistake.",
  },
  display: {
    pergunta: "What are the display options?",
    resposta:
      "The language of the app and how times are shown, in 12 or 24 hours. By default, both follow your computer’s settings.",
  },
  interface: {
    pergunta: "What are the interface options?",
    resposta:
      "Fine-tuning of how the app looks: contrast, how solid menus are, how wide messages can get, what each chat shows in the sidebar and how math is shown. Change them if something is hard to read or takes too much space.",
  },
  typography: {
    pergunta: "What is typography?",
    resposta:
      "The fonts the app uses for the interface, your messages, code and the terminal, and if long lines wrap onto the next one. Change it if text is too small, too big or hard to read.",
  },
  composer: {
    pergunta: "What is the composer?",
    resposta:
      "The box where you write messages to the agent. Here you choose if it shows formatting as you type, which key sends the message and if skills appear in the / menu.",
  },
  followUps: {
    pergunta: "What are follow-ups?",
    resposta:
      "Messages you send while the agent is still working. Queue keeps them until it finishes; Steer hands them over right away, to change what it is doing. A key combination does the opposite for one message.",
  },
  sideThreads: {
    pergunta: "What are subagents and side chats?",
    resposta:
      "Subagents are helpers an agent starts to do part of the work; side chats run next to the main chat. Here you choose if a click opens them in the side panel or in the main view.",
  },
  activity: {
    pergunta: "What is activity?",
    resposta:
      "Everything the agent does along the way: the commands it runs, the files it edits, the searches it makes. Here you choose how much of it shows in the chat. Approvals, questions and errors always show.",
  },
  screenReader: {
    pergunta: "What are the screen reader options?",
    resposta:
      "A screen reader reads the screen aloud for people who can’t see it well. Here you choose what it says about the open chat and what goes in the window title. Only useful if you use one.",
  },
  diffs: {
    pergunta: "What is a diff?",
    resposta:
      "A diff shows what changed in the code: added lines in green, removed lines in red. Here you choose its layout and colors, if files start open or closed, and if changes to spaces alone are hidden.",
  },
  pullRequests: {
    pergunta: "What is a pull request?",
    resposta:
      "A request to add a chat’s code changes to the main project, so they can be reviewed first. Here you choose if the app opens the pull request, or the list of changes, on its own when a chat has them.",
  },
  newProjects: {
    pergunta: "What are the new project options?",
    resposta:
      "Where the folder browser starts when you add a project, where cloned projects are saved, and where an assistant creates a project when you ask for a new one. Only change this if you keep your projects in a specific folder.",
  },
  newThreads: {
    pergunta: "What are the new chat defaults?",
    resposta:
      "The model each new chat starts with, the backup model used when the main one runs out of usage, and other starting choices such as permissions. Each project can have its own.",
  },
  usageLimits: {
    pergunta: "What are usage limits?",
    resposta:
      "Providers only let you use their models up to a limit, which resets after a while. Here you choose if a chat that hits the limit is snoozed until then, and if it continues on its own once the limit resets.",
  },
  textGeneration: {
    pergunta: "What is text generation?",
    resposta:
      "The model that writes short texts for you, like chat titles. It doesn’t have to be the model you code with: a fast, cheap one is enough.",
  },
  updates: {
    pergunta: "What are the update options?",
    resposta:
      "If the app checks for new versions of the providers and their lists of models, and if chats stopped by an update, a crash or a restart continue on their own. Leave them on unless you have a reason.",
  },
  backgroundActivity: {
    pergunta: "What is background activity?",
    resposta:
      "Work the app does on its own while you are not looking, like checking Git and the providers. Here you choose how often, and if the computer stays awake while agents are working.",
  },
  artifactsAndLogs: {
    pergunta: "What are artifacts and logs?",
    resposta:
      "Files the app keeps along the way: captures made in the built-in browser and old log files, which record what happened. Here you choose after how many days they are deleted, to free space.",
  },
  storageCleanup: {
    pergunta: "What is cleanup?",
    resposta:
      "Runs the cleanup rules right now, instead of waiting for the next automatic run, and shows what the last run deleted and kept.",
  },
  database: {
    pergunta: "What is reclaiming database space?",
    resposta:
      "After old history is cleaned up, the database file can stay the same size. Here you see which machines still have space to free and how to free it.",
  },
  diagnostics: {
    pergunta: "What are diagnostics?",
    resposta:
      "A technical page with the processes, resource use and logs of an environment. Useful when the app is slow or something fails and you want to see why, or to send the details to someone.",
  },
  app: {
    pergunta: "What is in the App section?",
    resposta:
      "The app’s version, how it updates and the welcome page. The assistants’ own settings are in the Assistants group of the menu.",
  },
  legal: {
    pergunta: "What is the Legal section?",
    resposta:
      "The licenses of this app and of the code it is built on. It is only for reading: nothing here changes how the app works.",
  },
  archive: {
    pergunta: "What are archived chats?",
    resposta:
      "Chats you archive leave the sidebar but are not deleted. Here you find them by project and can bring them back or delete them for good.",
  },
  environmentAccess: {
    pergunta: "What is environment access?",
    resposta:
      "An environment is a machine where agents work, like this computer. Here you see its version and choose who else can reach it: other devices on the network, your phone, outside agents through the MCP link, and what each device is allowed to do.",
  },
  localEnvironment: {
    pergunta: "What is the local environment?",
    resposta:
      "If agents can work on this computer. Turn it off only if you want to use the app just with other machines, like a server.",
  },
  environments: {
    pergunta: "What are machines?",
    resposta:
      "The machines where agents can work: this computer and others you connected, like a server or another computer. Here you add and manage them, as a list or a map, and choose if agents may work across linked machines.",
  },
  linkedEnvironments: {
    pergunta: "What are linked environments?",
    resposta:
      "Other machines linked to this one, such as a server, so agents here can start and drive chats there.",
  },
  deviceSources: {
    pergunta: "Where can emulators run?",
    resposta:
      "On this computer, on another computer you reach over SSH (a Mac for iPhones, for example), or on a cloud service like Expo. Add one when this computer can’t run the emulator you need.",
  },
  liveProcesses: {
    pergunta: "What are live processes?",
    resposta:
      "The programs the app is running right now, such as agents and terminals, with how much processor and memory each one uses. You can stop one that is stuck.",
  },
  resourceHistory: {
    pergunta: "What is resource history?",
    resposta:
      "How much processor time and memory the app’s programs used during the period you pick. It only records while this page is open.",
  },
  traceDiagnostics: {
    pergunta: "What are trace diagnostics?",
    resposta:
      "A summary of the app’s internal record of each step it takes, called spans: how many there were and how many failed. The tables below show the details, and the folder button opens the log files.",
  },
  latestFailures: {
    pergunta: "What are the latest failures?",
    resposta:
      "The steps that failed most recently, with the reason and how long they took. Look here first when something just went wrong.",
  },
  commonFailures: {
    pergunta: "What are the most common failures?",
    resposta:
      "Failures that keep happening, grouped by cause, with how many times they happened and when they were last seen.",
  },
  slowestSpans: {
    pergunta: "What are the slowest spans?",
    resposta: "The steps that took the longest. Useful to find out why the app feels slow.",
  },
  spanLogs: {
    pergunta: "What are span logs?",
    resposta:
      "The messages each step wrote, with the time and the level, like info or error. Useful when you need the exact detail of what happened.",
  },
  topSpanNames: {
    pergunta: "What are the top span names?",
    resposta:
      "The kinds of steps that happen most often, with how many failed and how long they take on average and at most.",
  },
  resourceMonitor: {
    pergunta: "What is the resource monitor?",
    resposta:
      "Live totals of what the app uses on this machine, adding up the server, the providers, the terminals, the desktop app and the monitor itself.",
  },
  hostAndCollection: {
    pergunta: "What is host and collection?",
    resposta:
      "The state of the computer itself (power, idle, lock and temperature) and if the monitor is collecting data as it should.",
  },
  resourceTimeline: {
    pergunta: "What is the resource timeline?",
    resposta: "A chart of resource use over time, so you can see when a spike happened.",
  },
  processTree: {
    pergunta: "What is the live process tree?",
    resposta: "All the app’s programs right now, shown as a tree: which program started which.",
  },
  applicationIo: {
    pergunta: "What is instrumented application I/O?",
    resposta:
      "How much data the app reads and writes, split by known operation, such as saving history or writing logs. It helps link a disk spike to its cause.",
  },
  telemetryExport: {
    pergunta: "What is OpenTelemetry export?",
    resposta:
      "Sends the app’s technical records (traces, metrics and logs) to an outside monitoring service you run. Leave it empty if you don’t use one.",
  },
  browserAgentAccess: {
    pergunta: "What is agent browser access?",
    resposta:
      "If agents can use the shared built-in browser, for example to open your site and test it. Each project can change this.",
  },
  browsing: {
    pergunta: "What are the browsing options?",
    resposta:
      "How the built-in browser behaves: profiles (separate logins and cookies), where links open, the search engine, and the default page size, zoom and appearance.",
  },
  browserRecordings: {
    pergunta: "What are browser recordings?",
    resposta:
      "Videos of the built-in browser. Here you choose how smooth they are and if key presses and mouse clicks show on them.",
  },
  repositoryDefaults: {
    pergunta: "What are the repository options?",
    resposta:
      "How the app looks after the project’s code: if it keeps the main branch up to date on its own, how pull requests are merged, and if agent credit lines are removed when merging. Each project can change this.",
  },
  versionControl: {
    pergunta: "What is version control?",
    resposta:
      "The tools that keep the history of your code, like Git, found on this environment. The app looks for them on its own; scan again after you install one.",
  },
  sourceControlProviders: {
    pergunta: "What are source control providers?",
    resposta:
      "Sites that keep your code online, like GitHub or GitLab, and if this environment is signed in to them.",
  },
  issueTrackers: {
    pergunta: "What are issue trackers?",
    resposta:
      "Tools where you keep tasks and bugs, like Linear or Jira. Connect one and link your projects to it, so its tasks show up next to the ones from GitHub.",
  },
  commitWriting: {
    pergunta: "What is commit and pull request writing?",
    resposta:
      "How agents write commit messages, pull request texts and branch names: the style, your own instructions and the model that writes them. It also turns on review guides, which explain the changes in a pull request.",
  },
  beta: {
    pergunta: "What are beta features?",
    resposta:
      "New features that are still being finished. They may change or have problems, so turn one on only if you want to try it.",
  },
  projectLicense: {
    pergunta: "What is the project license?",
    resposta:
      "The terms under which Joca Studio can be used and shared, and the credit to T3 Code, the app it is built on. It is only for reading.",
  },
  thirdPartyNotices: {
    pergunta: "What are third-party notices?",
    resposta:
      "The licenses of code and tools made by others that this app uses. Those licenses ask for them to be shown; you don’t need to change anything.",
  },
  projectActions: {
    pergunta: "What are actions?",
    resposta:
      "Commands you can run in this project with one click or a shortcut, like starting the site or running the tests. They can also come from the project’s t3.json file.",
  },
  projectRepositories: {
    pergunta: "What are repositories?",
    resposta:
      "The code folders that belong to this project on each machine. Add one if the project spans more than one folder.",
  },
  worktreeLayout: {
    pergunta: "What is the worktree layout?",
    resposta:
      "Commands from the project’s t3.json that create and remove its worktrees. They run on your machine with your permissions, so each one only runs after you approve it here.",
  },
  checkouts: {
    pergunta: "What are checkouts?",
    resposta:
      "The copies of this project on each machine. The grouping rule decides which copies the sidebar shows together as one project; changing it can move a copy to another project.",
  },
  danger: {
    pergunta: "What is the danger zone?",
    resposta:
      "Removes the project and its chats from the app. Your files on disk are not touched. Use it only when you are sure.",
  },
  providers: {
    pergunta: "What are providers?",
    resposta:
      "The AI services agents work with, like Claude or Codex. Here you add and set them up, and see if each one is working.",
  },
  providerInstance: {
    pergunta: "What is this provider?",
    resposta:
      "One AI service the agents can use. Here you see if it is working, give it a name and choose if the app may read how much of its usage you have left.",
  },
  providerSetup: {
    pergunta: "What is provider setup?",
    resposta: "What this provider needs before it works, such as signing in or an API key.",
  },
  providerRuntime: {
    pergunta: "What is the runtime?",
    resposta:
      "Technical options for the provider’s program, such as where it is installed and extra start options. Leave them as they are unless something doesn’t work.",
  },
  providerEnvironment: {
    pergunta: "What are provider variables?",
    resposta:
      "Extra values the provider’s program reads when it starts, such as API keys or server addresses. Only add them if the provider’s instructions ask for them.",
  },
  providerModels: {
    pergunta: "What are models?",
    resposta:
      "The AI models this provider offers. Here you hide the ones you don’t use, mark favorites, change their order or add your own.",
  },
  usageProviders: {
    pergunta: "What are usage providers?",
    resposta:
      "Extra places the app reads your remaining usage from, such as a CLIProxyAPI hub or a web address that reports it.",
  },
  textGenerators: {
    pergunta: "What are text generators?",
    resposta:
      "AI models you add through an API to write chat titles, commit messages and other short texts, without starting a coding agent. Once added, you can pick them in Text generation.",
  },
  providersAdvanced: {
    pergunta: "What are the advanced provider options?",
    resposta:
      "How often the app checks the providers’ status in the background, and if it checks for new versions of the providers and their lists of models. Leave them as they are unless you know you need to change them.",
  },
  scheduledTasks: {
    pergunta: "What are scheduled tasks?",
    resposta:
      "Jobs an agent does on its own at times you choose, like every morning or once a week. Here you create, change and see them for each environment.",
  },
  secretProviders: {
    pergunta: "What are secret providers?",
    resposta:
      "Password managers, like 1Password, where the app fetches keys and passwords when a provider needs them, so they are not written in the settings.",
  },
  microphone: {
    pergunta: "What are the microphone options?",
    resposta:
      "Which microphone is used for dictation (the first connected one on the list) and how the dictation shortcut works. You can also pause music while you record.",
  },
  transcription: {
    pergunta: "What is transcription?",
    resposta:
      "Turning what you say into text. Here you choose where it happens (on this computer or on an environment), the language, and if silences and filler words like “um” are removed.",
  },
  dictionary: {
    pergunta: "What is the dictionary?",
    resposta:
      "Names and words you want spelled your way, like brands or people’s names, so transcription writes them correctly. A project can have its own.",
  },
  transcriptCleanup: {
    pergunta: "What is transcript cleanup?",
    resposta:
      "A model tidies up the text you dictated before it goes into your message. Only text is sent, never audio, and it is off by default. You can also pick a phrase, like “scratch that”, to fix a mistake.",
  },
  worktreeCreation: {
    pergunta: "What is worktree creation?",
    resposta:
      "Where new worktrees are saved and which version of the code they start from: the latest one online or the one on your computer.",
  },
  branchNaming: {
    pergunta: "What is branch naming?",
    resposta:
      "Each worktree gets its own branch, a named line of work in Git. Here you choose how those names are made from your first message.",
  },
  worktreeCleanup: {
    pergunta: "What is worktree cleanup?",
    resposta:
      "Old worktrees take up disk space. Here you choose when they are deleted on their own: when their chat is deleted, when their pull request is merged or after some days without activity. You can keep the ones with local changes.",
  },
  savedPasswords: {
    pergunta: "What are saved passwords?",
    resposta:
      "Logins the built-in browser saved after you signed in to a site, so it can fill them in next time. Here you can search, see, edit and delete them, or bring in the ones you exported from another browser or password manager.",
  },
  cardsVault: {
    pergunta: "What are cards and the vault?",
    resposta:
      "The vault is the one machine that keeps your passwords and payment cards. The cards are the ones an assistant can use to pay, always with your approval on a device listed here. Here you also set how much the assistant may spend with each card. Other machines ask the vault over the link and never keep a copy.",
  },
  startup: {
    pergunta: "What is startup?",
    resposta: "Whether Joca Studio opens on its own when you turn on the computer.",
  },
  jocaWindow: {
    pergunta: "What is the assistant window?",
    resposta:
      "A small window that keeps an assistant on top of your other apps, with its own shortcut, so you can talk to it from anywhere.",
  },
  jocaProactivity: {
    pergunta: "What is proactivity?",
    resposta:
      "How much the assistant talks to you without being asked: when a worker finishes or gets stuck, when a routine finds something, and how many times per hour at most.",
  },
  jocaRules: {
    pergunta: "What are the assistant’s rules?",
    resposta:
      "What the assistant may do on its own and what needs your approval first. How much it may spend with each card is set in Passwords and cards.",
  },
  // JOCA: COMPUTADOR
  jocaComputerUse: {
    pergunta: "What is computer use?",
    resposta:
      "Agents read your open windows as text, and only take a screenshot when the text is not enough, so it costs few tokens. They click and type in the background where the app allows. Each app asks for your permission the first time, and Joca Studio itself is never read. On first use it installs Cua Driver, an open-source helper.",
  },
  jocaNotices: {
    pergunta: "What are the assistant’s notices?",
    resposta:
      "The notices the assistant leaves you and the log of what it did. Here you choose the hours when it stays quiet and the model that decides if something deserves a notice, and open the full list. Routines are now scheduled tasks.",
  },
  restartsAndIdle: {
    pergunta: "What happens after restarts and with idle chats?",
    resposta:
      "If chats stopped by an update, a crash or a restart continue on their own, and when long, idle Claude chats are compacted (summarized) so they cost less when you come back. Leave them on unless you have a reason.",
  },
  "/settings/labs": {
    pergunta: "What is Labs?",
    resposta:
      "New features that are still being finished, like workflows and prompt suggestions. They may change or have problems, so turn one on only if you want to try it.",
  },
} as const satisfies Readonly<Record<string, Explicacao>>;
