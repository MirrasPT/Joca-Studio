import type { JocaSettingsAccess, JocaSettingsSection } from "./tipos.ts";

const withMachine = ({ server }: JocaSettingsAccess) =>
  server === null ? ("needs-setup" as const) : ("available" as const);

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "github",
    groupId: "integrations-skills",
    order: 10,
    title: { en: "GitHub", pt: "GitHub" },
    help: {
      en: "Where your projects are kept with every version. Connect once, and the agents save and send for you.",
      pt: "Onde os teus projetos ficam guardados com todas as versões. Ligas uma vez, e os agentes guardam e enviam por ti.",
    },
    options: [
      {
        kind: "action",
        key: "jocaGithubAccount",
        targetId: "joca-github-account",
        title: { en: "GitHub account", pt: "Conta do GitHub" },
        terms: ["git", "conta", "ligar", "sign in", "login", "iniciar sessão", "connect"],
        scope: "person",
        availability: withMachine,
      },
      {
        kind: "data",
        key: "jocaProtectedBranches",
        targetId: "joca-github-projects",
        title: { en: "Projects on GitHub", pt: "Projetos no GitHub" },
        terms: ["main", "master", "branch", "repositório", "repository", "push"],
        scope: "project",
        availability: withMachine,
      },
    ],
  },
];
