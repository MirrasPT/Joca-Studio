// JOCA: ROT — as rotinas feitas: vigia dos trabalhadores, email importante, resumo da manhã,
// tarefas do serviço ligado e encomendas.
// JOCA: LIMPO — todas nascem desligadas («prontas a ligar»); o dono liga-as por conversa ou nas Definições.
import type { JocaRoutineDraft, JocaRoutinePreset } from "@t3tools/contracts";

export const JOCA_MAX_POR_HORA = 6;

// JOCA: TAREFAS
const instrucoesDasTarefas = (servico: string) =>
  `Vê as minhas tarefas no ${servico}. Traz-me as tarefas novas, as que têm prazo hoje, as que passaram do prazo e as que mudaram de estado.`;

export const PRESETS: Record<
  JocaRoutinePreset,
  { readonly draft: JocaRoutineDraft; readonly semCredencial: boolean }
> = {
  workers: {
    draft: {
      name: "Vigia dos trabalhadores",
      instructions:
        "Vê os trabalhadores deste computador e das máquinas ligadas. Avisa-me quando acabam, ficam à espera, dão erro ou param.",
      schedule: { type: "interval", everyMs: 600_000 },
      check: { kind: "workers", stalledMinutes: 30 },
      maxPerHour: JOCA_MAX_POR_HORA,
    },
    semCredencial: false,
  },
  email: {
    draft: {
      name: "Email importante",
      instructions: "Lê os emails novos e avisa-me só dos que precisam de mim.",
      schedule: { type: "interval", everyMs: 3_600_000 },
      check: { kind: "email" },
      maxPerHour: JOCA_MAX_POR_HORA,
      // JOCA: JOCA-V2
      delivery: "chat",
    },
    // Blocked until the owner gives the email credential (see `semear`).
    semCredencial: true,
  },
  morning: {
    draft: {
      name: "Resumo da manhã",
      instructions:
        "De manhã, junta a agenda de hoje, os emails que precisam de mim, os trabalhadores e o que aconteceu durante a noite.",
      schedule: { type: "fixed_time", timeOfDay: "08:30" },
      check: { kind: "morning" },
      maxPerHour: JOCA_MAX_POR_HORA,
      // JOCA: JOCA-V2 — a notice by default; the owner can switch it to JOCA's chat.
      delivery: "notice",
    },
    semCredencial: false,
  },
  // JOCA: TAREFAS — only made once a service is connected, with its name (see `presetDasTarefas`).
  tasks: {
    draft: {
      name: "Tarefas",
      instructions: instrucoesDasTarefas("serviço de tarefas"),
      schedule: { type: "interval", everyMs: 1_800_000 },
      check: { kind: "tasks" },
      maxPerHour: JOCA_MAX_POR_HORA,
      delivery: "chat",
    },
    semCredencial: false,
  },
  // JOCA: JOCA-V2 — blocked until the owner gives the real address (`.invalid` never resolves).
  orders: {
    draft: {
      name: "Encomendas",
      instructions:
        "Vê as encomendas novas que chegam por este endereço e traz-me as que precisam de mim.",
      schedule: { type: "interval", everyMs: 900_000 },
      check: {
        kind: "webhook",
        url: "https://endereco-por-indicar.invalid/encomendas",
        format: "json",
      },
      maxPerHour: JOCA_MAX_POR_HORA,
      delivery: "chat",
    },
    semCredencial: true,
  },
};

// JOCA: TAREFAS
export const presetDasTarefas = (nome: string): JocaRoutineDraft => ({
  ...PRESETS.tasks.draft,
  name: `Tarefas de ${nome}`.slice(0, 80),
  instructions: instrucoesDasTarefas(`serviço «${nome}»`),
});
