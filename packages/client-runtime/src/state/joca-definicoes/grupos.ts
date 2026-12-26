import type { JocaSettingsGroupId, JocaSettingsText } from "./tipos.ts";

export interface JocaSettingsGroup {
  readonly id: JocaSettingsGroupId;
  readonly title: JocaSettingsText;
  /** What the group is for, behind its help button. */
  readonly help: JocaSettingsText;
  /** Everyday words that find it. */
  readonly terms: ReadonlyArray<string>;
}

/** The ten groups, in the order every app lists them. */
export const JOCA_SETTINGS_GROUPS: ReadonlyArray<JocaSettingsGroup> = [
  {
    id: "general",
    title: { en: "General", pt: "Geral" },
    help: {
      en: "How the app looks and starts: language, appearance, keyboard shortcuts and opening with the computer. You also find the version and the licenses here.",
      pt: "Como a app se apresenta e arranca: língua, aspeto, atalhos de teclado e abrir com o computador. Também aqui estão a versão e as licenças.",
    },
    terms: ["língua", "idioma", "aspeto", "tema", "cores", "letra", "atalho", "arranque", "versão"],
  },
  {
    id: "assistants",
    title: { en: "Assistants", pt: "Assistentes" },
    help: {
      en: "Your assistants: what each one knows, how it should work, what it may do on its own and what it does at set times.",
      pt: "Os teus assistentes: o que cada um sabe, como deve trabalhar, o que pode fazer sozinho e o que faz a horas certas.",
    },
    terms: ["assistente", "memória", "instruções", "permissões", "rotina", "alarme", "agenda"],
  },
  {
    id: "chats",
    title: { en: "Chats and projects", pt: "Chats e projetos" },
    help: {
      en: "How chats behave: the model they start with, the folders and projects they work in, how you write and what happens to old ones.",
      pt: "Como os chats se comportam: o modelo com que começam, as pastas e os projetos onde trabalham, como escreves e o que acontece aos antigos.",
    },
    terms: ["conversa", "projeto", "pasta", "modelo", "branch", "arquivo", "escrever", "enviar"],
  },
  {
    id: "voice",
    title: { en: "Voice and screen", pt: "Voz e ecrã" },
    help: {
      en: "Talking instead of typing and showing your screen: the microphone, how speech becomes text, screenshots and recordings.",
      pt: "Falar em vez de escrever e mostrar o ecrã: o microfone, como a fala passa a texto, os prints e as gravações.",
    },
    terms: ["ditar", "ditado", "microfone", "falar", "transcrição", "tradutor", "prints", "gravar"],
  },
  {
    id: "intelligence",
    title: { en: "Intelligence", pt: "Inteligência" },
    help: {
      en: "The AI services you use, like Claude or Codex: your accounts, the models each one offers and how much you have spent.",
      pt: "Os serviços de IA que usas, como o Claude ou o Codex: as tuas contas, os modelos de cada um e quanto já gastaste.",
    },
    terms: ["conta", "claude", "codex", "gemini", "modelo", "gasto", "custo", "limite", "dinheiro"],
  },
  {
    id: "vault",
    title: { en: "Vault", pt: "Cofre" },
    help: {
      en: "Where your passwords, keys and cards are kept, which machine keeps them and how to get them back.",
      pt: "Onde ficam as tuas palavras-passe, chaves e cartões, que máquina os guarda e como os recuperar.",
    },
    terms: [
      "cofre",
      "palavra-passe",
      "password",
      "senha",
      "cartão",
      "chave",
      "recuperação",
      "cópia",
    ],
  },
  {
    id: "integrations-skills",
    title: { en: "Connections and skills", pt: "Ligações e skills" },
    help: {
      en: "Other services the app works with, like GitHub, Google and the built-in browser, and the extra tools agents can use.",
      pt: "Outros serviços com que a app trabalha, como o GitHub, o Google e o browser integrado, e as ferramentas extra dos agentes.",
    },
    terms: ["github", "google", "ligação", "browser", "navegador", "ferramenta", "skill", "mcp"],
  },
  {
    id: "machines",
    title: { en: "Machines and phone", pt: "Máquinas e telemóvel" },
    help: {
      en: "The computers and phones that work together: add one, see the ones you have, remove one, and choose who can reach this machine.",
      pt: "Os computadores e telemóveis que trabalham juntos: junta um, vê os que tens, retira um e escolhe quem chega a esta máquina.",
    },
    terms: ["computador", "telemóvel", "telefone", "aparelho", "juntar", "código", "acesso", "vps"],
  },
  {
    id: "notifications",
    title: { en: "Notifications", pt: "Avisos" },
    help: {
      en: "What calls your attention, on which device and at what hours it should stay quiet.",
      pt: "O que te chama, em que aparelho e a que horas deve ficar em silêncio.",
    },
    terms: ["aviso", "notificação", "alerta", "som", "silêncio", "horário", "sino"],
  },
  {
    id: "advanced",
    title: { en: "Advanced", pt: "Avançado" },
    help: {
      en: "What almost nobody needs: maintenance, disk space, diagnostics, emulators and features still being tried out. Everything works without coming here.",
      pt: "O que quase ninguém precisa: manutenção, espaço em disco, diagnóstico, emuladores e novidades em teste. Tudo funciona sem passares por aqui.",
    },
    terms: ["manutenção", "disco", "espaço", "diagnóstico", "emulador", "experiências", "beta"],
  },
];

export function jocaSettingsGroup(id: JocaSettingsGroupId): JocaSettingsGroup {
  return JOCA_SETTINGS_GROUPS.find((group) => group.id === id)!;
}
