import {
  AssistantId,
  EnvironmentId,
  type JocaAssistant,
  type JocaAssistantsSnapshot,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { assistentesDoEndereco, type EntradaDaMaquina, montarLista, ultimoUsado } from "./lista";

const CASA = EnvironmentId.make("casa");
const PORTATIL = EnvironmentId.make("portatil");
const LIGADA = { connectionState: "connected", isEnabled: true } as const;
const NADA = { aApagar: new Set<string>(), porDescobrir: false };

const assistente = (id: string, extra: Partial<JocaAssistant> = {}): JocaAssistant => ({
  id: AssistantId.make(id),
  environmentId: CASA,
  name: id,
  state: "ready",
  origin: "created",
  projectId: ProjectId.make(`pasta-${id}`),
  mainThreadId: ThreadId.make(`chat-${id}`),
  image: null,
  voice: null,
  modelSelection: null,
  proactivity: null,
  revision: 1,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...extra,
});
const retrato = (...assistants: ReadonlyArray<JocaAssistant>): JocaAssistantsSnapshot => ({
  assistants,
  suspendedAt: null,
  import: null,
});
const maquina = (
  environmentId: EnvironmentId,
  extra: Partial<EntradaDaMaquina> = {},
): EntradaDaMaquina => ({
  environmentId,
  label: environmentId,
  ligacao: LIGADA,
  leitura: { snapshot: retrato(), problem: null },
  pedidos: () => 0,
  ...extra,
});

describe("the list of every machine", () => {
  it("keeps an assistant whose deletion failed, and knows the one being deleted now", () => {
    const entradas = [
      maquina(CASA, {
        leitura: { snapshot: retrato(assistente("ana", { state: "deleting" })), problem: null },
      }),
    ];
    const [falhada] = montarLista(entradas, NADA).assistentes;
    expect(falhada).toMatchObject({ assistente: { state: "deleting" }, aApagar: false });
    const [agora] = montarLista(entradas, { ...NADA, aApagar: new Set(["casa:ana"]) }).assistentes;
    expect(agora?.aApagar).toBe(true);
  });

  it("shows what a machine that is off had, and can't create there", () => {
    const desligada = { connectionState: "reconnecting", isEnabled: true } as const;
    const { assistentes, maquinas } = montarLista(
      [
        maquina(CASA, {
          ligacao: desligada,
          leitura: { snapshot: retrato(assistente("ana")), problem: null },
        }),
        maquina(PORTATIL, { ligacao: desligada, leitura: null }),
      ],
      NADA,
    );
    expect(assistentes.map(({ assistente: { id }, ligada }) => [id, ligada])).toEqual([
      ["ana", false],
    ]);
    expect(maquinas.map(({ aviso, pronta }) => [aviso, pronta])).toEqual([
      [null, false],
      ["off", false],
    ]);
  });

  it("warns about each machine on its own, also when another one answered", () => {
    const { maquinas } = montarLista(
      [maquina(CASA), maquina(PORTATIL, { leitura: { snapshot: null, problem: "old-version" } })],
      NADA,
    );
    expect(maquinas.map(({ aviso, pronta }) => [aviso, pronta])).toEqual([
      [null, true],
      ["old-version", false],
    ]);
  });
});

it("tells two assistants with the same id apart by their machine", () => {
  const { assistentes } = montarLista(
    [CASA, PORTATIL].map((environmentId) =>
      maquina(environmentId, { leitura: { snapshot: retrato(assistente("ana")), problem: null } }),
    ),
    NADA,
  );
  const noEndereco = (environmentId: string | null) =>
    assistentesDoEndereco(assistentes, { assistantId: "ana", environmentId }).map(
      (item) => item.environmentId,
    );
  expect(noEndereco("portatil")).toEqual(["portatil"]);
  // An address from before says no machine: both show, and the person picks.
  expect(noEndereco(null)).toEqual(["casa", "portatil"]);
});

it("the shortcut takes the assistant opened last, never one still being made or deleted", () => {
  const { assistentes } = montarLista(
    [
      maquina(CASA, {
        leitura: {
          snapshot: retrato(
            assistente("ana"),
            assistente("bia"),
            assistente("caio", { state: "deleting" }),
          ),
          problem: null,
        },
      }),
    ],
    NADA,
  );
  const ultimo = (chat: string | null) => ultimoUsado(assistentes, chat)?.assistente.id;
  expect(ultimo("casa:chat-bia")).toBe("bia");
  expect(ultimo("casa:chat-caio")).toBe("ana");
  expect(ultimo("portatil:chat-bia")).toBe("ana");
  expect(ultimo(null)).toBe("ana");
  expect(ultimoUsado([], "casa:chat-bia")).toBeNull();
});
