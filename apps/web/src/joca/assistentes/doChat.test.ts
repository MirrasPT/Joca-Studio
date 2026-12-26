import { AssistantId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { seguirAssistente } from "./doChat";
import type { AssistenteNaLista } from "./lista";

const CASA = EnvironmentId.make("casa");
const PASTA = ProjectId.make("pasta-da-ana");
const ana = (state: "ready" | "deleting", name = "Ana") =>
  ({
    environmentId: CASA,
    assistente: {
      id: AssistantId.make("ana"),
      name,
      state,
      mainThreadId: ThreadId.make("permanente"),
      projectId: PASTA,
    },
  }) as unknown as AssistenteNaLista;
const chat = (id: string) => ({ environmentId: CASA, threadId: ThreadId.make(id) });

it("says an assistant was deleted only when it is the assistant that went away", () => {
  const aberto = seguirAssistente(null, [ana("ready")], chat("bot-promovido"), PASTA);
  expect(aberto).toMatchObject({ name: "Ana", deleted: false });

  // Archived elsewhere: the chat loses its row, and with it its project.
  const arquivado = seguirAssistente(aberto, [ana("ready")], chat("bot-promovido"), null);
  expect(arquivado).toBe(aberto);

  const apagado = seguirAssistente(arquivado, [ana("deleting")], chat("bot-promovido"), null);
  expect(apagado).toMatchObject({ name: "Ana", deleted: true });
  expect(seguirAssistente(apagado, [], chat("bot-promovido"), null)).toBe(apagado);

  expect(seguirAssistente(apagado, [ana("ready")], chat("outro"), null)).toBeNull();
});

it("follows a new name, and an assistant that is back", () => {
  const antes = seguirAssistente(null, [ana("ready")], chat("permanente"), null);
  const depois = seguirAssistente(antes, [ana("ready", "Rita")], chat("permanente"), null);
  expect(depois).toMatchObject({ name: "Rita", deleted: false });
  const semLista = seguirAssistente(depois, [], chat("permanente"), null);
  expect(seguirAssistente(semLista, [ana("ready", "Rita")], chat("permanente"), null)).toEqual(
    depois,
  );
});
