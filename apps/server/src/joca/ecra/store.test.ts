import { it } from "@effect/vitest";
import { MessageId, ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";

import migration192 from "../../persistence/Migrations/192_JocaScreenRecordings.ts";
import { makeScreenStore } from "./store.ts";

describe("joca_screen_recordings migration 192 and SQLite store", () => {
  it.effect("applies migration 192, persists recordings, lists by thread and deletes", () =>
    Effect.gen(function* () {
      yield* migration192;
      const store = yield* makeScreenStore;

      const threadId = ThreadId.make("thread-screen-1");
      const preparing = yield* store.upsert({
        recordingId: "rec-1",
        threadId,
        messageId: null,
        status: "preparing",
        policy: "local",
        videoAttachmentId: null,
        timeline: { width: 1280, height: 720, durationMs: 4000, samples: [], clicks: [] },
        trimStartMs: 0,
        trimEndMs: null,
        message: null,
        fallbackReason: null,
        error: null,
      });
      expect(preparing.status).toBe("preparing");

      const msgId = MessageId.make("joca-screen-rec-1");
      const sent = yield* store.upsert({
        recordingId: "rec-1",
        threadId,
        messageId: msgId,
        status: "sent",
        policy: "local",
        videoAttachmentId: "att-vid-1",
        timeline: null,
        trimStartMs: 500,
        trimEndMs: 3500,
        message: {
          versao: 1,
          via: "local",
          modelo: "transcribe-cpp",
          gravacao: {
            videoPath: "/tmp/rec-1.mp4",
            videoAttachmentId: "att-vid-1",
            duracaoMs: 3000,
            largura: 1280,
            altura: 720,
            tamanhoBytes: 12345,
          },
          transcricao: {
            lingua: "pt",
            texto: "Olha aqui no botão.",
            segmentos: [
              {
                id: "seg_01",
                t0Ms: 0,
                t1Ms: 2500,
                texto: "Olha aqui no botão.",
                momentosIds: [],
              },
            ],
          },
          momentos: [],
          mensagemChat: {
            textoComMarcas: "**[00:00]** Olha aqui no botão.",
            blocos: [{ tipo: "texto", texto: "**[00:00]** Olha aqui no botão." }],
            videoAnexo: {
              path: "/tmp/rec-1.mp4",
              attachmentId: "att-vid-1",
              mimeType: "video/mp4",
              bytes: 12345,
            },
          },
        },
        fallbackReason: null,
        error: null,
      });
      expect(sent.status).toBe("sent");
      expect(sent.messageId).toBe(msgId);

      const byMsg = yield* store.getByMessageId(msgId);
      expect(byMsg?.recordingId).toBe("rec-1");
      expect(byMsg?.message?.transcricao.segmentos).toHaveLength(1);

      const byThread = yield* store.listByThread(threadId);
      expect(byThread).toHaveLength(1);

      expect(yield* store.deleteById("rec-1")).not.toBeNull();
      expect(yield* store.getByMessageId(msgId)).toBeNull();
      expect(yield* store.listByThread(threadId)).toHaveLength(0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
