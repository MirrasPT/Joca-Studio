import type { JocaSettingsAccess, JocaSettingsSection } from "./tipos.ts";

const comMaquina = ({ server }: JocaSettingsAccess) =>
  server === null ? ("needs-setup" as const) : ("available" as const);

/** Names only: search never shows a value from the vault. */
export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "vault-import",
    groupId: "vault",
    order: 15,
    title: { en: "Import and old versions", pt: "Importar e versões antigas" },
    help: {
      en: "Bring passwords from your browser or another manager, and go back to an earlier value.",
      pt: "Traz palavras-passe do browser ou de outro gestor, e volta a um valor anterior.",
    },
    options: [
      {
        kind: "action",
        key: "jocaVaultImport",
        targetId: "joca-vault-import",
        title: { en: "Import passwords", pt: "Importar palavras-passe" },
        terms: ["importar", "import", "csv", "bitwarden", "chrome", "versão", "version", "repor"],
        scope: "person",
        availability: comMaquina,
      },
    ],
  },
  {
    id: "vault-items",
    groupId: "vault",
    order: 20,
    title: { en: "Codes and personal details", pt: "Códigos e dados pessoais" },
    help: {
      en: "The assistant can fill them in only on the sites you choose, and never sees them.",
      pt: "O assistente só os pode preencher nos sites que escolheres, e nunca os vê.",
    },
    options: [
      {
        kind: "data",
        key: "jocaVaultItems",
        targetId: "joca-vault-items",
        title: { en: "Codes, PINs and personal details", pt: "Códigos, PINs e dados pessoais" },
        terms: ["2fa", "totp", "otp", "pin", "api key", "chave de api", "nif", "morada", "address"],
        scope: "person",
        availability: comMaquina,
      },
    ],
  },
  {
    id: "vault-backups",
    groupId: "vault",
    order: 30,
    title: { en: "Backups and recovery", pt: "Cópias e recuperação" },
    help: {
      en: "Encrypted copies of the vault and the conversations, and the phrase that opens them.",
      pt: "Cópias cifradas do cofre e das conversas, e a frase que as abre.",
    },
    options: [
      {
        kind: "action",
        key: "jocaBackups",
        targetId: "joca-backups",
        title: { en: "Backups", pt: "Cópias de segurança" },
        terms: ["backup", "restore", "repor", "recuperar", "recovery phrase", "frase"],
        scope: "machine",
        availability: comMaquina,
      },
    ],
  },
];
