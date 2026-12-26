// JOCA: JOCA-CHEFE
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { type MaquinaNoPanorama, PANORAMA_MAX, textoDoEstudio } from "./panorama.ts";

const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-01T10:00:00.000Z"));
const minutosAtras = (n: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(agora.getTime() - n * 60_000));
const mac = EnvironmentId.make("environment-mac");

const fio = (
  id: string,
  status: MaquinaNoPanorama["fios"][number]["status"],
  minutos: number,
  extra: Partial<MaquinaNoPanorama["fios"][number]> = {},
) => ({
  threadId: ThreadId.make(id),
  projectId: ProjectId.make("project:loja"),
  title: `Chat ${id}`,
  status,
  updatedAt: minutosAtras(minutos),
  relationshipToParent: null,
  ...extra,
});

const pc: MaquinaNoPanorama = {
  label: "PC",
  environmentId: null,
  ligada: true,
  projetos: [
    {
      id: ProjectId.make("project:loja"),
      title: "Loja",
      archivedAt: null,
      workspaceRoot: "C:/P/loja",
    },
    {
      id: ProjectId.make("project:antigo"),
      title: "Antigo",
      archivedAt: minutosAtras(10_000),
      workspaceRoot: "C:/P/antigo",
    },
  ],
  fios: [
    fio("a", "running", 2),
    fio("b", "waiting", 5),
    fio("c", "failed", 90),
    fio("d", "completed", 3000),
    fio("sub", "running", 1, { relationshipToParent: "subagent" }),
  ],
};

describe("textoDoEstudio", () => {
  it("writes each machine with its projects, threads and ids", () => {
    expect(
      textoDoEstudio([pc, { ...pc, label: "Mac", environmentId: mac, ligada: false }], agora),
    ).toBe(
      [
        "Máquina «PC» (esta)",
        "Projetos (1): Loja [project:loja]",
        "Arquivados (1): Antigo",
        "A trabalhar: «Chat sub» [sub] em Loja; «Chat a» [a] em Loja",
        "À espera do dono: «Chat b» [b] em Loja",
        "Parados ou com erro: «Chat c» [c] em Loja",
        "Por projeto:",
        "- Loja [project:loja] em C:/P/loja: «Chat a» [a] a trabalhar, há 2 min; «Chat b» [b] à espera de resposta, há 5 min; «Chat c» [c] parado, há 1 h",
        "",
        "Máquina «Mac» (environmentId: environment-mac) — sem ligação",
      ].join("\n"),
    );
  });

  it("cuts long lists with +N and says nenhum for empty ones", () => {
    const muitos: MaquinaNoPanorama = {
      ...pc,
      projetos: Array.from({ length: 45 }, (_, i) => ({
        id: ProjectId.make(`p${i}`),
        title: `P${i}`,
        archivedAt: null,
        workspaceRoot: `C:/P/p${i}`,
      })),
      fios: [],
    };
    const texto = textoDoEstudio([muitos], agora);
    expect(texto).toContain("Projetos (45): P0 [p0];");
    expect(texto).toContain("; +5\n");
    expect(texto).toContain("A trabalhar: nenhum");
    expect(texto).toContain("Por projeto:\nnenhum");
  });

  // JOCA: JOCA-V2
  it("says what waits for an answer, what is unread and the last reply", () => {
    const texto = textoDoEstudio(
      [
        {
          ...pc,
          fios: [
            fio("a", "running", 2, { pendente: "pergunta", ultimaMensagem: "Qual   cor\nqueres?" }),
            fio("d", "completed", 30, { porLer: true }),
            fio("e", "completed", 40, { porLer: false }),
          ],
        },
      ],
      agora,
    );
    expect(texto).toContain("À espera do dono: «Chat a» [a] em Loja");
    expect(texto).toContain(
      "«Chat a» [a] à espera de resposta (pergunta pendente), há 2 min, última: «Qual cor queres?»; «Chat d» [d] por ler, há 30 min; «Chat e» [e] acabou, há 40 min",
    );
  });

  it("stays within 8 000 characters", () => {
    const enorme: MaquinaNoPanorama = {
      ...pc,
      projetos: Array.from({ length: 40 }, (_, i) => ({
        id: ProjectId.make(`p${i}`),
        title: "x".repeat(200),
        archivedAt: null,
        workspaceRoot: `C:/P/p${i}`,
      })),
    };
    const texto = textoDoEstudio([enorme, enorme, enorme], agora);
    expect(texto.length).toBe(PANORAMA_MAX);
    expect(texto.endsWith("…")).toBe(true);
  });
});
