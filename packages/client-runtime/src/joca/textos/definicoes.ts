import { JOCA_SETTINGS_CATALOG } from "../../state/joca-definicoes/catalogo.ts";
import { JOCA_SETTINGS_GROUPS } from "../../state/joca-definicoes/grupos.ts";
import type { JocaTexts } from "./tipos.ts";

// The groups and the catalog already carry both languages; repeating the pairs here would let them drift.
const settingsTexts = Object.fromEntries(
  [
    ...JOCA_SETTINGS_GROUPS.flatMap(({ title, help }) => [title, help]),
    ...JOCA_SETTINGS_CATALOG.flatMap(({ title, help, options }) => [
      title,
      help,
      ...options.map((option) => option.title),
    ]),
  ].map(({ en, pt }) => [en, pt]),
);

export const texts: JocaTexts = {
  exatas: {
    "Your assistants, their routines and any agent that runs gws can use these accounts.":
      "Os teus assistentes, as rotinas deles e qualquer agente que use o gws podem usar estas contas.",
    "Floating assistant window": "Janela flutuante do assistente",
    "Keep the assistant in a small window on top of the others.":
      "Mantém o assistente numa janela pequena por cima das outras.",
    "You can also ask the assistant in the chat to create, pause or redirect a routine.":
      "Também podes pedir ao assistente no chat para criar, pausar ou redirecionar uma rotina.",
    "Where the folder browser starts when you add a project, where cloned projects are saved, and where an assistant creates a project when you ask for a new one. Only change this if you keep your projects in a specific folder.":
      "Onde a escolha de pastas começa quando juntas um projeto, onde se guardam os projetos clonados e onde um assistente cria um projeto quando lhe pedes um novo. Só mudes isto se guardas os teus projetos numa pasta específica.",
    "The app’s version, how it updates and the welcome page. The assistants’ own settings are in the Assistants group of the menu.":
      "A versão da app, como se atualiza e a página de boas-vindas. As definições próprias dos assistentes estão no grupo Assistentes do menu.",
    "The vault is the one machine that keeps your passwords and payment cards. The cards are the ones an assistant can use to pay, always with your approval on a device listed here. Here you also set how much the assistant may spend with each card. Other machines ask the vault over the link and never keep a copy.":
      "O cofre é a única máquina que guarda as tuas palavras-passe e cartões de pagamento. Os cartões são os que um assistente pode usar para pagar, sempre com a tua aprovação num aparelho desta lista. Aqui também defines quanto o assistente pode gastar com cada cartão. As outras máquinas pedem ao cofre pela ligação e nunca guardam uma cópia.",
    "How much the assistant talks to you without being asked: when a worker finishes or gets stuck, when a routine finds something, and how many times per hour at most.":
      "Quanto o assistente fala contigo sem lhe pedires: quando um trabalhador acaba ou fica preso, quando uma rotina encontra algo, e quantas vezes por hora no máximo.",
    "What are the assistant’s rules?": "O que são as regras do assistente?",
    "What the assistant may do on its own and what needs your approval first. How much it may spend with each card is set in Passwords and cards.":
      "O que o assistente pode fazer sozinho e o que precisa primeiro da tua aprovação. Quanto pode gastar com cada cartão define-se em Palavras-passe e cartões.",
    "What are the assistant’s notices?": "O que são os avisos do assistente?",
    "The notices the assistant leaves you and the log of what it did. Here you choose the hours when it stays quiet and the model that decides if something deserves a notice, and open the full list. Routines are now scheduled tasks.":
      "Os avisos que o assistente te deixa e o registo do que fez. Aqui escolhes as horas em que fica calado e o modelo que decide se algo merece um aviso, e abres a lista completa. As rotinas são agora tarefas agendadas.",
    ...settingsTexts,
    "Assistant window": "Janela do assistente",
    "Features still being tried out. They can change or go away.":
      "Novidades ainda em teste. Podem mudar ou desaparecer.",
    "Navigation entries": "Entradas da barra lateral",
    "Pages in this group": "Páginas deste grupo",
    Proactivity: "Proatividade",
    "Resize image attachments": "Reduzir as imagens anexadas",
    "Restore defaults": "Voltar ao de origem",
    "Some settings were not restored": "Algumas definições não voltaram ao de origem",
    Startup: "Arranque",
    "Clear search": "Limpar procura",
    "1 dictation will be deleted.": "Vai ser apagado 1 ditado.",
    "Add keys, MCP servers and accounts on the computer, in Settings → Connections and skills.":
      "Junta chaves, servidores MCP e contas no computador, em Definições → Ligações e skills.",
    "Change it anyway?": "Mudar na mesma?",
    "Choices still to send": "Escolhas por enviar",
    "Could not check what would be deleted, so nothing changed.":
      "Não deu para ver o que ia ser apagado, por isso nada mudou.",
    "Could not confirm this account.": "Não deu para confirmar esta conta.",
    "Each assistant now has its own instructions and memory, here on its page.":
      "Cada assistente tem agora as suas instruções e a sua memória, aqui na página dele.",
    "Each assistant now has its own instructions and memory. Choose which one to open.":
      "Cada assistente tem agora as suas instruções e a sua memória. Escolhe qual queres abrir.",
    "GitHub: could not confirm this account.": "GitHub: não deu para confirmar esta conta.",
    "Muted assistant: it no longer exists": "Assistente calado: já não existe",
    "Muted assistant: not on any machine connected now":
      "Assistente calado: não está em nenhuma máquina ligada agora",
    "Muted project: it no longer exists": "Projeto calado: já não existe",
    "Muted project: not on any machine connected now":
      "Projeto calado: não está em nenhuma máquina ligada agora",
    "Muted assistant: it no longer exists. Remove": "Assistente calado: já não existe. Tirar",
    "Muted assistant: not on any machine connected now. Remove":
      "Assistente calado: não está em nenhuma máquina ligada agora. Tirar",
    "Muted project: it no longer exists. Remove": "Projeto calado: já não existe. Tirar",
    "Muted project: not on any machine connected now. Remove":
      "Projeto calado: não está em nenhuma máquina ligada agora. Tirar",
    "Names and terms to spell your way.": "Nomes e termos para escrever à tua maneira.",
    "New dictations stop being kept.": "Os ditados novos deixam de ser guardados.",
    "No machine is connected.": "Não há nenhuma máquina ligada.",
    "Raise the cap in Settings → Vault on the computer.":
      "Sobe o teto em Definições → Cofre no computador.",
    "Saved on this device and on the machines you connect.":
      "Fica neste aparelho e nas máquinas que ligares.",
    "The audio of 1 dictation will be deleted. Its text stays.":
      "Vai ser apagado o som de 1 ditado. O texto fica.",
    "Use the other": "Usar a outra",
    Keep: "Manter",
    "Google did not answer": "O Google não respondeu",
    "GitHub did not answer in time.": "O GitHub não respondeu a tempo.",
    "In any program": "Em qualquer programa",
    "Talk to the assistant": "Falar com o assistente",
    "Works even with the app behind other windows. Only on this computer.":
      "Funciona mesmo com a app atrás de outras janelas. Só neste computador.",
    "No keys": "Sem teclas",
    "The separate project copies chats work in.":
      "As cópias separadas do projeto onde os chats trabalham.",
    "Updates in the background, disk space and cleanup.":
      "Atualizações por trás, espaço em disco e limpeza.",
    "Virtual iPhones and Android phones to test apps on.":
      "iPhones e telemóveis Android virtuais para experimentar apps.",
    "What is running and what went wrong, for when you ask for help.":
      "O que está a correr e o que falhou, para quando pedires ajuda.",
    "The language of the app on this phone.": "A língua da app neste telemóvel.",
    "Colors, light or dark, and the size of the text.":
      "Cores, claro ou escuro, e o tamanho da letra.",
    "What each chat shows in the list and what a swipe does.":
      "O que cada chat mostra na lista e o que faz arrastar para o lado.",
    "Which tabs show at the bottom and in what order.":
      "Que separadores aparecem em baixo e por que ordem.",
    "What the Return key does while you write.": "O que faz a tecla Enter enquanto escreves.",
    "Version, updates and licenses.": "Versão, atualizações e licenças.",
    "What the assistant knows about you. You can correct or delete it.":
      "O que o assistente sabe de ti. Podes corrigir ou apagar.",
    "How the assistant should talk and work.": "Como o assistente deve falar e trabalhar.",
    "How much the assistant does without being asked.": "Quanto o assistente faz sem lhe pedires.",
    "Work that starts by itself at set times.": "Trabalho que começa sozinho a horas certas.",
    "How a new chat starts and what happens to old ones.":
      "Como começa um chat novo e o que acontece aos antigos.",
    "What happens to a message sent while the agent works.":
      "O que acontece a uma mensagem enviada enquanto o agente trabalha.",
    "How projects and new chats are grouped in the list.":
      "Como os projetos e os chats novos se arrumam na lista.",
    "Chats you put away. You can bring them back.":
      "Chats que arrumaste. Podes trazê-los de volta.",
    "Microphone, turning speech into text and reading aloud.":
      "Microfone, passar a fala a texto e ler em voz alta.",
    "Your Claude, Codex and other AI accounts.":
      "As tuas contas do Claude, do Codex e de outras IA.",
    "How much you have used of each account.": "Quanto já usaste de cada conta.",
    "Google, GitHub and the other services the assistant uses.":
      "Google, GitHub e os outros serviços que o assistente usa.",
    "Extra tools the agents can use.": "Ferramentas extra que os agentes podem usar.",
    "Where code and issues are kept, like GitHub.":
      "Onde ficam o código e as issues, como o GitHub.",
    "The computers this phone works with.": "Os computadores com que este telemóvel trabalha.",
    "What needs you now.": "O que precisa de ti agora.",
    "When routines notify you and at what hours they stay quiet.":
      "Quando as rotinas te avisam e a que horas ficam em silêncio.",
    "What this phone tells you while the app is closed.":
      "O que este telemóvel te diz com a app fechada.",
    "Updates and restarts of your computers.": "Atualizar e reiniciar os teus computadores.",
    "Space the app takes on this phone.": "Espaço que a app ocupa neste telemóvel.",
    "What went wrong, for when you ask for help.": "O que falhou, para quando pedires ajuda.",
    Organization: "Organização",
    "Notices and quiet hours": "Avisos e horas de silêncio",
    "Notifications on this phone": "Avisos neste telemóvel",
    "It shows here once this phone is connected to a computer.":
      "Aparece aqui quando este telemóvel estiver ligado a um computador.",
    "Text size and font": "Letra e tamanho",
    Math: "Fórmulas",
    "Restore default settings?": "Voltar às definições de origem?",
    "See computers": "Ver computadores",
    "This computer has no assistant folder yet, because the app keeps its data inside a code project. Start the app with its data in a normal folder and this shows up here.":
      "Este computador ainda não tem a pasta do assistente, porque a app guarda os dados dentro de um projeto de código. Abre a app com os dados numa pasta normal e isto aparece aqui.",
    "Only in the computer app: a browser can’t keep a window on top of the others.":
      "Só na app de computador: um browser não consegue manter uma janela por cima das outras.",
    "Only in the computer app: a browser can’t open it for you.":
      "Só na app de computador: um browser não a consegue abrir por ti.",
    "This computer doesn’t let the app do it. Add it to the programs that start with the system.":
      "Este computador não deixa a app fazê-lo. Junta-a aos programas que abrem com o sistema.",
    "Usage data is off unless this computer was set up to send it. The policy is the one from the original T3 Code, which this app is built on.":
      "Os dados de utilização estão desligados, a não ser que este computador tenha sido preparado para os enviar. A política é a do T3 Code original, a base desta app.",
    // Diagnostics: a source's state and the computer's heat.
    Degraded: "Com falhas",
    "Thermal state:": "Estado térmico:",
    Nominal: "Normal",
    Fair: "Um pouco quente",
    Serious: "Quente",
    Critical: "Muito quente",
    // Connections: an MCP server the form refuses.
    "The address needs a site name, such as https://example.com/mcp.":
      "O endereço precisa do nome do site, por exemplo https://example.com/mcp.",
    "A variable or header name has spaces or signs it cannot have.":
      "Um nome de variável ou de cabeçalho tem espaços ou sinais que não pode ter.",
  },
  padroes: {
    "Press {0} anywhere to talk to the assistant.":
      "Carrega em {0} em qualquer sítio para falar com o assistente.",
    "{0} is taken by another app. Click the eye to talk to the assistant.":
      "{0} está ocupado por outra app. Clica no olho para falar com o assistente.",
    "Same keys as {0}. Change one of them.": "Mesmas teclas que {0}. Muda uma delas.",
    "Change {0}": "Alterar {0}",
    "Your assistant lives on {0}, which isn’t connected. Connect to it and this shows up here.":
      "O teu assistente vive em {0}, que não está ligado. Liga-te a esse computador e isto aparece aqui.",
    "Kept: {0}. The other: {1}.": "Ficou: {0}. A outra: {1}.",
    "On all your machines: {0}.": "Em todas as tuas máquinas: {0}.",
    "On {0}: {1}.": "Em {0}: {1}.",
    "Only on this device: {0}.": "Só neste aparelho: {0}.",
    "Only what was changed in the project {0}, on {1}: {2}.":
      "Só o que foi mudado no projeto {0}, em {1}: {2}.",
    "Saved on this device and on your machines: {0}.":
      "Fica neste aparelho e nas tuas máquinas: {0}.",
    "The audio of {0} dictations will be deleted. The text stays.":
      "Vai ser apagado o som de {0} ditados. O texto fica.",
    "This device may not change settings on {0}, so your choices do not go there.":
      "Este aparelho não pode mudar definições em {0}, por isso as tuas escolhas não vão para lá.",
    "Too big to send, so they stay on this device: {0}.":
      "São grandes demais para enviar e ficam só neste aparelho: {0}.",
    "{0} dictations will be deleted.": "Vão ser apagados {0} ditados.",
    "{0} did not take these yet, and the app keeps trying: {1}.":
      "{0} ainda não recebeu isto e a app continua a tentar: {1}.",
    "{0} does not know these yet: {1}. Update the app there.":
      "{0} ainda não conhece isto: {1}. Atualiza lá a app.",
    "{0} has an older version of the app. Update it there to share your choices.":
      "{0} tem uma versão antiga da app. Atualiza-a lá para partilhar as tuas escolhas.",
    "{0} is off. Connect it to restore.": "{0} está desligada. Liga-te a ela para repor.",
    "{0}: two machines had different choices": "{0}: duas máquinas tinham escolhas diferentes",
    "Still changed: {0}. Try again.": "Continuam alteradas: {0}. Tenta outra vez.",
    "This will reset: {0}.": "Vai voltar ao de origem: {0}.",
    "Line {0} needs the form NAME=value, with no spaces in the name.":
      "A linha {0} tem de ser NOME=valor, sem espaços no nome.",
  },
};
