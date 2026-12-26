// JOCA: ROT
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  JocaNotice,
  JocaRoutineDraft,
  // JOCA: JOCA-V2
  jocaRoutineDeliveryDefault,
} from "./jocaRotinas.ts";
import { jocaPersonSettings, jocaPersonValueProblem } from "./jocaPreferencias.ts";
import { ServerSettings, ServerSettingsPatch } from "./settings.ts";

const decodeNotice = Schema.decodeUnknownSync(JocaNotice);
const encodeNotice = Schema.encodeSync(JocaNotice);
const decodeDraft = Schema.decodeUnknownSync(JocaRoutineDraft);
const encodeDraft = Schema.encodeSync(JocaRoutineDraft);
const decodeSettings = Schema.decodeSync(ServerSettings);
const decodePatch = Schema.decodeSync(ServerSettingsPatch);

const aviso = {
  id: "aviso-1",
  kind: "needsYou",
  status: "open",
  title: "Criar a rotina «Página»?",
  body: "De hora a hora.",
  createdAt: "2026-11-30T10:00:00.000Z",
  urgent: false,
  quiet: false,
  source: { type: "proposal" },
  action: {
    type: "proposal",
    proposal: {
      operation: "create",
      routineId: null,
      draft: {
        name: "Página",
        instructions: "Avisa-me quando aparecer «esgotado».",
        schedule: { type: "interval", everyMs: 3_600_000 },
        check: { kind: "page", url: "https://exemplo.test", contains: "esgotado" },
      },
      before: null,
      threadId: null,
    },
  },
  expiresAt: "2026-12-01T10:00:00.000Z",
};

describe("jocaRotinas", () => {
  it("decodes and encodes a notice with a proposal", () => {
    const decoded = decodeNotice(aviso);
    expect(decoded.action?.type).toBe("proposal");
    expect(encodeNotice(decoded)).toEqual(aviso);
  });

  it("refuses a routine that runs more often than every 10 minutes", () => {
    const draft = (everyMs: number) => ({
      name: "Vigia",
      instructions: "Vê.",
      schedule: { type: "interval", everyMs },
      check: { kind: "always" },
    });
    expect(() => decodeDraft(draft(599_999))).toThrow();
    const ok = decodeDraft(draft(600_000));
    expect(encodeDraft(ok)).toEqual(draft(600_000));
  });

  it("defaults the decision model and no quiet hours, and refuses an hour that is not one", () => {
    expect(decodeSettings({}).jocaDecisionProvider).toBe("jev");
    expect(jocaPersonSettings({}).jocaQuietHours).toBeNull();
    const horas = (start: string) =>
      jocaPersonValueProblem("jocaQuietHours", { start, end: "08:00" });
    expect(horas("23:00")).toBeNull();
    expect(horas("7:00")).not.toBeNull();
  });

  it("leaves the folder for JOCA's new projects unset by default", () => {
    expect(decodeSettings({}).jocaDefaultProjectsDir).toBeNull();
    expect(decodePatch({ jocaDefaultProjectsDir: "C:/Projetos" }).jocaDefaultProjectsDir).toBe(
      "C:/Projetos",
    );
  });

  // JOCA: JOCA-V2
  it("takes a delivery and the new checks, and keeps old drafts without a delivery", () => {
    const draft = (check: unknown, delivery?: string) => ({
      name: "Vigia",
      instructions: "Vê.",
      schedule: { type: "interval", everyMs: 900_000 },
      check,
      ...(delivery === undefined ? {} : { delivery }),
    });
    expect(decodeDraft(draft({ kind: "email" })).delivery).toBeUndefined();
    expect(decodeDraft(draft({ kind: "email" }, "both")).delivery).toBe("both");
    expect(() => decodeDraft(draft({ kind: "email" }, "push"))).toThrow();
    const gmail = draft({ kind: "gmail", account: "trabalho", query: "from:joana" }, "chat");
    expect(encodeDraft(decodeDraft(gmail))).toEqual(gmail);
    // JOCA: CONEXOES — any configured Google account id is valid; only the id shape is checked.
    expect(() => decodeDraft(draft({ kind: "gmail", account: "Outra conta" }))).toThrow();
    const tasks = draft({ kind: "tasks", dueToday: true, overdue: false });
    expect(encodeDraft(decodeDraft(tasks))).toEqual(tasks);
    const webhook = draft({
      kind: "webhook",
      url: "https://loja.test/api/orders",
      format: "json",
      secretName: "loja-token",
      itemsPath: "data.orders",
      idPath: "id",
    });
    expect(encodeDraft(decodeDraft(webhook))).toEqual(webhook);
    expect(() =>
      decodeDraft(draft({ kind: "webhook", url: "https://loja.test", format: "xml" })),
    ).toThrow();
  });

  // JOCA: JOCA-V2
  it("sends the watch and the morning summary to notices and the rest to JOCA's chat", () => {
    expect(jocaRoutineDeliveryDefault("workers")).toBe("notice");
    expect(jocaRoutineDeliveryDefault("morning")).toBe("notice");
    for (const kind of ["always", "email", "gmail", "tasks", "webhook", "page"] as const) {
      expect(jocaRoutineDeliveryDefault(kind)).toBe("chat");
    }
  });

  // JOCA: JOCA-V2
  it("defaults JOCA's proactivity to balanced, routines on, and lets the patch change it", () => {
    expect(decodeSettings({}).jocaProactivity).toEqual({
      level: "balanced",
      wakeOnWorkerDone: true,
      wakeOnWorkerBlocked: true,
      wakeOnRoutines: true,
      autoNudgeStalled: false,
      maxProactivePerHour: 6,
    });
    const passivo = {
      level: "passive",
      wakeOnWorkerDone: false,
      wakeOnWorkerBlocked: true,
      wakeOnRoutines: false,
      autoNudgeStalled: false,
      maxProactivePerHour: 1,
    } as const;
    expect(decodePatch({ jocaProactivity: passivo }).jocaProactivity).toEqual(passivo);
    expect(() =>
      decodePatch({ jocaProactivity: { ...passivo, maxProactivePerHour: 31 } }),
    ).toThrow();
    expect(() =>
      decodePatch({ jocaProactivity: { ...passivo, level: "loud" as never } }),
    ).toThrow();
  });
});
