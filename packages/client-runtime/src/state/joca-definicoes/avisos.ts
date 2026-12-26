import type { AssistantId, ProjectId } from "@t3tools/contracts";
import { fusoDaPessoa } from "@t3tools/shared/jocaSilencio";

import type { JocaSettingsAccess, JocaSettingsSection } from "./tipos.ts";

const comMaquina = ({ server }: JocaSettingsAccess) =>
  server === null ? ("needs-setup" as const) : ("available" as const);

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "background",
    groupId: "general",
    order: 60,
    title: { en: "In the background", pt: "Em segundo plano" },
    help: {
      en: "What happens to the work when you close the window.",
      pt: "O que acontece ao trabalho quando fechas a janela.",
    },
    options: [
      {
        kind: "value",
        key: "jocaCloseAction",
        restore: "with-group",
        targetId: "joca-close-action",
        title: { en: "Closing the window", pt: "Fechar a janela" },
        terms: ["tray", "bandeja", "relógio", "quit", "sair", "fechar tudo", "segundo plano"],
        scope: "device",
        availability: () => "available",
        defaultValue: "background",
        read: ({ client }) => client.jocaCloseAction,
        write: ({ updateClient }, value: "background" | "quit") =>
          updateClient({ jocaCloseAction: value }),
        reset: ({ updateClient }) => updateClient({ jocaCloseAction: "background" }),
      },
    ],
  },
  {
    id: "notices-quiet",
    groupId: "notifications",
    order: 20,
    title: { en: "Do not disturb", pt: "Não incomodar" },
    help: {
      en: "Everything still goes to the bell, to see when you want.",
      pt: "Fica tudo no sino na mesma, para veres quando quiseres.",
    },
    options: [
      {
        kind: "value",
        key: "jocaQuietHours",
        restore: "with-group",
        targetId: "joca-quiet-hours",
        title: { en: "Quiet hours", pt: "Horas de silêncio" },
        terms: ["silêncio", "noite", "night", "dnd", "não incomodar", "sleep"],
        scope: "person",
        availability: comMaquina,
        defaultValue: null,
        read: ({ person }) => person.jocaQuietHours,
        write: ({ updatePerson }, value: { start: string; end: string } | null) =>
          updatePerson({ jocaQuietHours: value, jocaQuietTimeZone: fusoDaPessoa() }),
        reset: ({ updatePerson }) =>
          updatePerson({ jocaQuietHours: null, jocaQuietTimeZone: null }),
      },
      {
        kind: "value",
        key: "jocaQuietExceptions",
        restore: "with-group",
        targetId: "joca-quiet-exceptions",
        title: { en: "What still gets through", pt: "O que passa na mesma" },
        terms: ["exceções", "exceptions", "alarme", "alarm", "pagamento", "payment"],
        scope: "person",
        availability: comMaquina,
        defaultValue: ["alarm", "needsYou", "payment"],
        read: ({ person }) => person.jocaQuietExceptions,
        write: ({ updatePerson }, value: ReadonlyArray<"alarm" | "needsYou" | "payment">) =>
          updatePerson({ jocaQuietExceptions: value }),
        reset: ({ updatePerson }) =>
          updatePerson({ jocaQuietExceptions: ["alarm", "needsYou", "payment"] }),
      },
    ],
  },
  {
    id: "notices-muted",
    groupId: "notifications",
    order: 30,
    title: { en: "Muted", pt: "Calados" },
    help: {
      en: "Finished work from muted projects and assistants only shows in the bell.",
      pt: "O trabalho acabado dos projetos e assistentes calados só aparece no sino.",
    },
    options: [
      {
        kind: "value",
        key: "jocaMutedProjects",
        restore: "with-group",
        targetId: "joca-muted-projects",
        title: { en: "Muted projects", pt: "Projetos calados" },
        terms: ["mute", "calar", "silenciar", "projeto", "project"],
        scope: "person",
        availability: comMaquina,
        defaultValue: [],
        read: ({ person }) => person.jocaMutedProjects,
        write: ({ updatePerson }, value: ReadonlyArray<ProjectId>) =>
          updatePerson({ jocaMutedProjects: value }),
        reset: ({ updatePerson }) => updatePerson({ jocaMutedProjects: [] }),
      },
      {
        kind: "value",
        key: "jocaMutedAssistants",
        restore: "with-group",
        targetId: "joca-muted-assistants",
        title: { en: "Muted assistants", pt: "Assistentes calados" },
        terms: ["mute", "calar", "silenciar", "assistente", "assistant"],
        scope: "person",
        // Cala-se na página de cada assistente (`CalarAssistenteRow`), não numa lista aqui.
        availability: () => "hidden",
        defaultValue: [],
        read: ({ person }) => person.jocaMutedAssistants,
        write: ({ updatePerson }, value: ReadonlyArray<AssistantId>) =>
          updatePerson({ jocaMutedAssistants: value }),
        reset: ({ updatePerson }) => updatePerson({ jocaMutedAssistants: [] }),
      },
    ],
  },
];
