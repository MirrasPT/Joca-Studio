// Que programas o computador deixa abrir e conduzir, seja qual for a resposta da pessoa: o nome
// conta sempre da mesma forma, os terminais ficam de fora e alguns pedem de cada vez.
import { eGestorDePasswords } from "@t3tools/shared/jocaPartilha";

// Windows ignores dots and spaces at the end of a file name: `cmd.` runs `cmd`.
const semFim = (nome: string) => nome.trim().replace(/[.\s]+$/, "");

/** How a program is named everywhere: lower case, without `.exe` or `.app`. */
export const normalizarPrograma = (nome: string): string =>
  semFim(semFim(nome).replace(/\.(?:exe|app)$/i, "")).toLowerCase();

/** A permission target, comparable with one saved before names were normalised. */
export const mesmoAlvo = (guardado: string, alvo: string): boolean =>
  guardado.startsWith("computer:")
    ? `computer:${normalizarPrograma(guardado.slice("computer:".length))}` === alvo.toLowerCase()
    : guardado === alvo;

const PALAVRAS_DE_TERMINAL = new Set([
  "cmd",
  "powershell",
  "pwsh",
  "powershell_ise",
  "windowsterminal",
  "windows terminal",
  "wt",
  "terminal",
  "iterm",
  "iterm2",
  "conhost",
  "openconsole",
  "mintty",
  "git-bash",
  "bash",
  "sh",
  "zsh",
  "fish",
  "wsl",
  "wslhost",
  "ubuntu",
  "debian",
  "alacritty",
  "wezterm",
  "wezterm-gui",
  "kitty",
  "hyper",
  "tabby",
  "warp",
  "ghostty",
  "konsole",
  "gnome-terminal",
  "gnome-terminal-server",
  "xterm",
  "xfce4-terminal",
  "tilix",
  "terminator",
  "git-cmd",
  "conemu",
  "conemu64",
  "cmder",
  "putty",
  "msys2",
  "mingw64",
  "ucrt64",
]);
/** The long names the Start menu and window titles give them. */
const NOMES_DE_TERMINAL =
  /powershell|command prompt|windows terminal|git (?:bash|cmd)|native tools|linha de comandos|prompt de comando|s[ií]mbolo del sistema|invite de commandes|eingabeaufforderung|prompt dei comandi/;

/** Typing into one would walk past the Permissions: the agent has a terminal of its own. */
export const eTerminal = (programa: string): boolean => {
  const nome = normalizarPrograma(programa);
  return PALAVRAS_DE_TERMINAL.has(nome) || NOMES_DE_TERMINAL.test(nome);
};

const DEFINICOES = new Set([
  "systemsettings",
  "settings",
  "system settings",
  "system preferences",
  "definições",
  "definicoes",
  "definições do sistema",
  "paramètres",
  "configuración",
  "einstellungen",
  "impostazioni",
  "ajustes",
  "réglages",
  "control",
  "control panel",
  "painel de controlo",
  "mmc",
  "msconfig",
  "sechealthui",
  "windows security",
  "segurança do windows",
  "regedit",
  "registry editor",
  "editor de registo",
  "taskmgr",
  "task manager",
  "gestor de tarefas",
  "activity monitor",
  "monitor de atividade",
  "passwords",
  "palavras-passe",
  "credential manager",
  "gestor de credenciais",
  "configurações",
  "painel de controle",
  "editor do registro",
  "gerenciador de tarefas",
  "gerenciador de credenciais",
  // The file manager and «Run»: an address bar or a box that starts any program, a terminal too.
  "explorer",
  "file explorer",
  "explorador de ficheiros",
  "explorador de arquivos",
  "executar",
  "run",
]);

/** System settings, the registry, the task manager, password managers: asked every single time. */
export const pedeSempre = (programa: string): boolean => {
  const nome = normalizarPrograma(programa);
  return DEFINICOES.has(nome) || /joca[\s_-]?studio/.test(nome) || eGestorDePasswords(nome);
};

/** Never opened by an agent: its address bar starts anything by name. */
export const eExplorador = (programa: string): boolean =>
  /^(?:explorer|file explorer|explorador de (?:ficheiros|arquivos))$/.test(
    normalizarPrograma(programa),
  );

/** `launch_app` takes a program's name: never a path, a link, a script or arguments. */
export const eSoUmNome = (nome: string): boolean =>
  semFim(nome) !== "" &&
  !/[\\/:"!]/.test(nome) &&
  !/(?:^|\s)-{1,2}[^\s-]/.test(nome) &&
  !/\.(?:bat|cmd|ps1|vbs|vbe|js|jse|wsf|hta|lnk|url|msc|cpl|scr|com|msi)$/i.test(semFim(nome));
