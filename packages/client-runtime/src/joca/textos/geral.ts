import type { JocaTexts } from "./tipos.ts";

// The refusal of a version too old; old chats saved it with «T3 Code».
const versionRefusals = Object.fromEntries(
  ["T3 Code", "Joca Studio"].flatMap((app) => [
    [
      `{0} {1} does not work with this ${app} release. Update {2} to {3}, then retry.`,
      "O {0} {1} não funciona com esta versão do Joca Studio. Atualiza o {2} para {3} e tenta outra vez.",
    ],
    [
      `{0} {1} does not work with this ${app} release. Update it in Antigravity setup to {2}, then retry.`,
      "O {0} {1} não funciona com esta versão do Joca Studio. Atualiza-o para {2} na configuração do Antigravity e tenta outra vez.",
    ],
    [
      `{0} {1} does not work with this ${app} release. Update the Antigravity executable at {2} to {3}, then retry.`,
      "O {0} {1} não funciona com esta versão do Joca Studio. Atualiza o executável do Antigravity em {2} para {3} e tenta outra vez.",
    ],
  ]),
);

// What `providerCompatibility.ts` says about a version, alone, with the one to use, and on Homebrew.
const COMPATIBILITY = [
  [
    "This provider version is known to be incompatible with this Joca Studio release.",
    "Esta versão do agente não funciona com esta versão do Joca Studio.",
  ],
  [
    "This provider version is outside the supported range for this Joca Studio release.",
    "Esta versão do agente não é suportada por esta versão do Joca Studio.",
  ],
  [
    "This provider version has limited compatibility with this Joca Studio release.",
    "Esta versão do agente só funciona em parte com esta versão do Joca Studio.",
  ],
] as const;
const compatibilityWithVersion = Object.fromEntries(
  COMPATIBILITY.flatMap(([english, portuguese]) => [
    [`${english} Use {0}.`, `${portuguese} Usa {0}.`],
    [
      `${english} Homebrew's local package metadata may be stale. Run brew update && {0} on this environment's host, then refresh provider status.`,
      `${portuguese} A lista do Homebrew neste computador pode estar desatualizada: corre brew update && {0} e atualiza o estado do agente.`,
    ],
    [
      `${english} Use {0}. Homebrew's local package metadata may be stale. Run brew update && {1} on this environment's host, then refresh provider status.`,
      `${portuguese} Usa {0}. A lista do Homebrew neste computador pode estar desatualizada: corre brew update && {1} e atualiza o estado do agente.`,
    ],
  ]),
);

/** Texts of screens that belong to no area. */
export const texts: JocaTexts = {
  exatas: {
    ...Object.fromEntries(COMPATIBILITY),
    "This project no longer exists.": "Este projeto já não existe.",
    "Could not open this old chat. Try again.":
      "Não foi possível abrir este chat antigo. Tenta outra vez.",
    "Joca Studio could not do that. Try again.":
      "O Joca Studio não conseguiu fazer isso. Tenta outra vez.",
    "Could not prepare the Codex folder. Try again.":
      "Não foi possível preparar a pasta do Codex. Tenta outra vez.",
    "Could not start the agent session. Try again.":
      "Não foi possível arrancar a sessão do agente. Tenta outra vez.",
    "Could not read the project folder to review it. Try again.":
      "Não foi possível ler a pasta do projeto para a rever. Tenta outra vez.",
    "Could not read this project's Git data. Try again.":
      "Não foi possível ler os dados do Git deste projeto. Tenta outra vez.",
    "Could not save the file. Try again.": "Não foi possível guardar o ficheiro. Tenta outra vez.",
    "Could not create the project. Try again.":
      "Não foi possível criar o projeto. Tenta outra vez.",
    "Could not save the project. Try again.":
      "Não foi possível guardar o projeto. Tenta outra vez.",
    "Could not delete the project. Try again.":
      "Não foi possível apagar o projeto. Tenta outra vez.",
    "The latest provider version is incompatible with this Joca Studio release. Review provider settings.":
      "A versão mais recente do agente não funciona com esta versão do Joca Studio. Revê as definições do agente.",
    // Whole, because the phone only takes a pattern with more words than this one has.
    "Preparing Claude…": "A preparar o Claude…",
    "Preparing Grok Build…": "A preparar o Grok Build…",
    // The server names the chats without a project's project.
    "No project": "Sem projeto",
    "Turned off.": "Desligado.",
    "More unchanged context may be available": "Pode haver mais linhas sem alterações",
    "Got it": "Percebi",
    "Previous version": "Versão anterior",
    "Could not check for an earlier version.": "Não foi possível ver se há uma versão anterior.",
    "There is no earlier version kept on this computer.":
      "Não há nenhuma versão anterior guardada neste computador.",
    "Things changed since this screen was opened. Open it again.":
      "Algo mudou desde que abriste este ecrã. Abre-o outra vez.",
    "Going back…": "A voltar…",
    "The app closes and opens the earlier version. Your data is copied first; if the copy fails, nothing changes.":
      "A app fecha e abre a versão anterior. Os teus dados são copiados antes; se a cópia falhar, nada muda.",
    "Continue with another model": "Continuar com outro modelo",
    "Could not continue with another model.": "Não foi possível continuar com outro modelo.",
    "1 sheet": "1 folha",
    healthy: "tudo bem",
    // Already Portuguese ("You"); the dictionary knows it as the English short for Tuesday.
    Tu: "Tu",
    "What is startup?": "Para que serve o arranque?",
    "This version does not keep permissions yet.": "Esta versão ainda não guarda permissões.",
    "Follow-ups": "Mensagens seguintes",
    Composer: "Caixa de escrita",
    "Show options": "Mostrar as opções",
    "What is this group for?": "Para que serve este grupo?",
    "Back to the list": "Voltar à lista",
    "This file is damaged or is not a Word document.":
      "Este ficheiro está estragado ou não é um documento Word.",
    "This file is damaged or is not a spreadsheet.":
      "Este ficheiro está estragado ou não é uma folha de cálculo.",
    "This file is damaged or is not a presentation.":
      "Este ficheiro está estragado ou não é uma apresentação.",
    "Free the memory the model uses": "Libertar a memória do modelo",
    "No connection. This updates when it is back.":
      "Sem ligação. Isto atualiza-se quando ela voltar.",
    "This assistant was deleted": "Este assistente foi apagado",
    "Its chats are in the archive and its folder was kept.":
      "Os chats dele estão no arquivo e a pasta ficou guardada.",
    "New chat": "Novo chat",
    "App language": "Língua da app",
    "App language uses the clock of the language chosen above.":
      "«Língua da app» usa o relógio da língua escolhida em cima.",
    "Cancelled because the server restarted before the provider work completed.":
      "Parou porque o servidor reiniciou antes de o trabalho acabar.",
    "Cancelled because the server shut down before the provider work completed.":
      "Parou porque o servidor se desligou antes de o trabalho acabar.",
    "T3 Code restarted and resumed this turn": "O Joca Studio reiniciou e retomou este trabalho",
    "This T3 Code server doesn't recognize the app. If your agent runs on another computer, open this link on that computer.":
      "Este servidor do Joca Studio não reconhece a app. Se o teu agente corre noutro computador, abre esta ligação nesse computador.",
    "This sign-in link names an unknown app. Start the sign-in again from it.":
      "Esta ligação é de uma app desconhecida. Começa de novo o início de sessão a partir dela.",
    // Written by the server: why an agent is out, as the model picker and the chat show it.
    "Codex CLI is not signed in. Sign in from Codex's provider settings, or run `codex login`.":
      "O Codex não tem sessão iniciada. Inicia sessão nas definições do Codex, ou corre `codex login`.",
    "Claude Code is not signed in. Sign in to Claude Code in this provider's settings, or run `claude auth login`, then try again.":
      "O Claude Code não tem sessão iniciada. Inicia sessão nas definições do Claude Code, ou corre `claude auth login`, e tenta outra vez.",
    "Codex is disabled in T3 Code settings.": "O Codex está desligado nas definições.",
    "Claude is disabled in T3 Code settings.": "O Claude está desligado nas definições.",
    "Codex provider status has not been checked in this session yet.":
      "O estado do Codex ainda não foi verificado.",
    "Claude provider status has not been checked in this session yet.":
      "O estado do Claude ainda não foi verificado.",
    "Timed out while checking Codex app-server provider status.":
      "O Codex demorou demasiado a responder.",
    "Codex did not return its model catalog in time.":
      "O Codex não mandou a lista de modelos a tempo.",
    "Claude Agent CLI (`claude`) was not found on PATH.":
      "Não encontrei o Claude (`claude`) neste computador.",
    "Claude Agent CLI is installed but failed to run.":
      "O Claude está instalado, mas não arrancou.",
    "Claude Agent CLI is installed but failed to run. Timed out while running command.":
      "O Claude está instalado, mas não respondeu a tempo.",
    "Failed to execute Claude Agent CLI health check.": "Não deu para verificar o Claude.",
    "Claude Agent CLI failed while checking account status.":
      "O Claude falhou ao verificar a conta.",
    "Could not verify Claude authentication status from initialization result.":
      "Não deu para confirmar a sessão do Claude.",
    "a newer version": "uma versão mais recente",
    "Provider session failed to open": "Não foi possível abrir a sessão do agente",
    "Provider turn failed to start": "O agente não conseguiu começar a resposta",
    "Provider turn recovery failed": "Não foi possível recuperar a resposta do agente",
    "Turn failed to start": "A resposta não chegou a começar",
    "Queued provider could not start": "O agente em espera não conseguiu arrancar",
    "Workspace preparation failed": "Não foi possível preparar a pasta de trabalho",
    "Cannot compact without the thread's worktree":
      "Sem a pasta de trabalho do chat não dá para compactar",
    "Native fork failed": "Não foi possível duplicar o chat",
    "Steer delivery not confirmed": "Não se confirmou que a indicação chegou",
    "Answer delivery not confirmed": "Não se confirmou que a resposta chegou",
    "Branch not renamed": "O ramo não mudou de nome",
  },
  padroes: {
    // Project changes that failed (`ProjectMutation.ts`).
    "Could not get branch {0} of pull request #{1} as {2}.":
      "Não foi possível ir buscar o ramo {0} do pull request #{1} como {2}.",
    "The folder {0} does not exist.": "A pasta {0} não existe.",
    "{0} is a file, not a folder.": "{0} é um ficheiro, não uma pasta.",
    "Joca Studio does not have permission to use the folder {0}.":
      "O Joca Studio não tem permissão para usar a pasta {0}.",
    "Could not create the folder {0}.": "Não foi possível criar a pasta {0}.",
    "Could not open the folder {0}.": "Não foi possível abrir a pasta {0}.",
    "The folder {0} already belongs to another project.": "A pasta {0} já é de outro projeto.",
    // Half a translation left an English verb in a Portuguese sentence («Não conseguiu mutate»).
    "Failed to {0}": "Failed to {0}",
    ...compatibilityWithVersion,
    "Antigravity {0} no longer works with this Joca Studio release. Update it in Antigravity setup.":
      "O Antigravity {0} já não funciona com esta versão do Joca Studio. Atualiza-o na configuração do Antigravity.",
    "Antigravity {0} predates the Antigravity CLI and no longer works with this Joca Studio release. Update it in Antigravity setup.":
      "O Antigravity {0} é anterior ao programa atual e já não funciona com esta versão do Joca Studio. Atualiza-o na configuração do Antigravity.",
    "Antigravity {0} only serves allowlisted editors, not Joca Studio. Update it in Antigravity setup to {1} or newer, then retry.":
      "O Antigravity {0} só serve alguns editores, e o Joca Studio não é um deles. Atualiza-o para {1} ou mais recente na configuração do Antigravity e tenta outra vez.",
    "Antigravity {0} only serves allowlisted editors, not Joca Studio. Update the Antigravity executable at {1} to {2} or newer, then retry.":
      "O Antigravity {0} só serve alguns editores, e o Joca Studio não é um deles. Atualiza o executável do Antigravity em {1} para {2} ou mais recente e tenta outra vez.",
    "Go back to version {0}": "Voltar à versão {0}",
    "Go back to version {0}?": "Voltar à versão {0}?",
    "Version {0} is neither kept on this computer nor published.":
      "A versão {0} não está guardada neste computador nem publicada.",
    "Version {0} can't read your data: a newer version changed it. Nothing was touched.":
      "A versão {0} não consegue ler os teus dados: uma versão mais nova mudou-os. Não se mexeu em nada.",
    "Version {0} opens in place of this one. Your data is copied first.":
      "A versão {0} abre no lugar desta. Os teus dados são copiados antes.",
    "Nothing changed: your data could not be copied. {0}":
      "Nada mudou: não foi possível copiar os teus dados. {0}",
    "Nothing changed: the earlier version could not be fetched. {0}":
      "Nada mudou: não foi possível ir buscar a versão anterior. {0}",
    "The earlier version was not installed. {0}": "A versão anterior não foi instalada. {0}",
    "Does not understand {0}.": "Não percebe {0}.",
    "Understands only {0}.": "Só percebe {0}.",
    "Understands {0} and 1 more language.": "Percebe {0} e mais 1 língua.",
    "Understands {0} and {1} more languages.": "Percebe {0} e mais {1} línguas.",
    "{0} sheets": "{0} folhas",
    "Preparing {0}…": "A preparar o {0}…",
    "Could not download what {0} needs. Check the internet connection and try again.":
      "Não foi possível descarregar o que o {0} precisa. Vê a ligação à internet e tenta outra vez.",
    "Could not download what {0} needs: the connection's certificate is not trusted ({1}). If this computer uses a proxy or private CA, set NODE_USE_SYSTEM_CA=1 or add the CA to NODE_EXTRA_CA_CERTS and restart.":
      "Não foi possível descarregar o que o {0} precisa: o certificado da ligação não é de confiança ({1}). Se este computador usa um proxy ou certificados da empresa, define NODE_USE_SYSTEM_CA=1 ou junta o certificado a NODE_EXTRA_CA_CERTS e reinicia.",
    "Could not download what {0} needs: the server answered with HTTP {1}. Try again later.":
      "Não foi possível descarregar o que o {0} precisa: o servidor respondeu com HTTP {1}. Tenta mais tarde.",
    "What was downloaded for {0} did not pass its safety check, so nothing was installed. Try again.":
      "O que foi descarregado para o {0} não passou na verificação de segurança, por isso nada foi instalado. Tenta outra vez.",
    "Could not save what {0} needs. Check the free disk space and try again.":
      "Não foi possível guardar o que o {0} precisa. Vê o espaço livre no disco e tenta outra vez.",
    "{0} is not prepared on this computer yet.": "O {0} ainda não está preparado neste computador.",
    "Search {0} files": "Pesquisar nos ficheiros de {0}",
    "Codex CLI is not signed in. Sign in from Codex's provider settings, or run `codex login` with CODEX_HOME set to {0}.":
      "O Codex não tem sessão iniciada. Inicia sessão nas definições do Codex, ou corre `codex login` com CODEX_HOME definido como {0}.",
    ...versionRefusals,
  },
};
