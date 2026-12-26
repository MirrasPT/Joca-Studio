import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, type JocaWorker, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mSource } from "gt-react";

import type { MessageResolver } from "../../../i18n/messages";
import {
  estadoDoOlho,
  estadoDoSatelite,
  fecharAoPerderFoco,
  OLHO_FEITO_MS,
  pilulas,
  primeiraFrase,
  resumirResposta,
  rotuloDaTecla,
  satelites,
  temBrilho,
  ultimasMensagens,
} from "./logica";

const AGORA = Date.parse("2026-12-01T12:00:00.000Z");

const base = {
  voz: "idle",
  joca: null,
  jocaATrabalharDesde: null,
  haTrabalhadoresACorrer: false,
  trabalhadoresMudaramEm: null,
  feitoEm: null,
  falando: false,
  agora: AGORA,
} as const;

describe("estadoDoOlho", () => {
  it("listens while recording or transcribing, thinks while preparing", () => {
    expect(estadoDoOlho({ ...base, voz: "recording" })).toBe("listening");
    expect(estadoDoOlho({ ...base, voz: "transcribing" })).toBe("listening");
    expect(estadoDoOlho({ ...base, voz: "preparing" })).toBe("thinking");
    expect(estadoDoOlho({ ...base, voz: "post-processing" })).toBe("thinking");
  });

  it("speaks only when told to, which this wave never does", () => {
    expect(estadoDoOlho({ ...base, falando: true })).toBe("speaking");
    expect(estadoDoOlho({ ...base, falando: false })).toBe("idle");
  });

  it("thinks while JOCA works, for at most 120 s", () => {
    const joca = "trabalhar" as const;
    expect(estadoDoOlho({ ...base, joca, jocaATrabalharDesde: AGORA - 119_000 })).toBe("thinking");
    expect(estadoDoOlho({ ...base, joca, jocaATrabalharDesde: AGORA - 121_000 })).toBe("idle");
  });

  it("shows done for a moment after JOCA stops", () => {
    expect(estadoDoOlho({ ...base, feitoEm: AGORA - OLHO_FEITO_MS + 1 })).toBe("done");
    expect(estadoDoOlho({ ...base, feitoEm: AGORA - OLHO_FEITO_MS - 1 })).toBe("idle");
  });

  it("looks for at most 10 s after the running workers change", () => {
    const correr = { ...base, haTrabalhadoresACorrer: true };
    expect(estadoDoOlho({ ...correr, trabalhadoresMudaramEm: AGORA - 9_000 })).toBe("look");
    expect(estadoDoOlho({ ...correr, trabalhadoresMudaramEm: AGORA - 11_000 })).toBe("idle");
    expect(
      estadoDoOlho({ ...base, haTrabalhadoresACorrer: false, trabalhadoresMudaramEm: AGORA }),
    ).toBe("idle");
  });
});

describe("temBrilho", () => {
  it("glows with an open notice that needs the owner or JOCA waiting", () => {
    expect(temBrilho({ alertasAbertos: 1, joca: null })).toBe(true);
    expect(temBrilho({ alertasAbertos: 0, joca: "espera" })).toBe(true);
    expect(temBrilho({ alertasAbertos: 0, joca: "trabalhar" })).toBe(false);
  });
});

function worker(
  state: JocaWorker["state"],
  options: { readonly id?: string; readonly lastSummaryAt?: string | null } = {},
): JocaWorker {
  return {
    environmentId: EnvironmentId.make("env"),
    machine: null,
    threadId: ThreadId.make(options.id ?? state),
    projectId: ProjectId.make("p"),
    title: options.id ?? state,
    task: "",
    state,
    launchedAt: "2026-12-01T11:00:00.000Z",
    lastSummaryAt: options.lastSummaryAt ?? null,
  };
}

describe("estadoDoSatelite", () => {
  it("maps each worker state", () => {
    expect(estadoDoSatelite(worker("working"), AGORA)).toBe("corre");
    expect(estadoDoSatelite(worker("waiting"), AGORA)).toBe("precisa");
    expect(estadoDoSatelite(worker("failed"), AGORA)).toBe("precisa");
    expect(estadoDoSatelite(worker("stalled"), AGORA)).toBe("precisa");
    expect(estadoDoSatelite(worker("unknown"), AGORA)).toBeNull();
  });

  it("keeps a finished worker for 30 min after its summary", () => {
    const ha = (min: number) => new Date(AGORA - min * 60_000).toISOString();
    expect(estadoDoSatelite(worker("done", { lastSummaryAt: ha(29) }), AGORA)).toBe("pronto");
    expect(estadoDoSatelite(worker("done", { lastSummaryAt: ha(31) }), AGORA)).toBeNull();
    expect(estadoDoSatelite(worker("done"), AGORA)).toBeNull();
  });
});

describe("satelites and pilulas", () => {
  const recente = new Date(AGORA - 60_000).toISOString();
  const workers = [
    worker("done", { id: "d1", lastSummaryAt: recente }),
    worker("working", { id: "w1" }),
    worker("waiting", { id: "n1" }),
    worker("working", { id: "w2" }),
    worker("unknown", { id: "u1" }),
    worker("working", { id: "w3" }),
    worker("failed", { id: "n2" }),
    worker("done", { id: "d2", lastSummaryAt: recente }),
  ];

  it("shows at most 3 dots, needs-you first, then running, then done", () => {
    expect(satelites(workers, AGORA).map((s) => s.worker.title)).toEqual(["n1", "n2", "w1"]);
  });

  it("shows at most 6 pills in the same order", () => {
    expect(pilulas(workers, AGORA).map((s) => s.worker.title)).toEqual([
      "n1",
      "n2",
      "w1",
      "w2",
      "w3",
      "d1",
    ]);
  });
});

describe("resumirResposta", () => {
  it("strips markdown and code", () => {
    expect(
      resumirResposta("**Feito.** Vê o [chat](https://x.test).\n\n```ts\nconst a = 1;\n```"),
    ).toBe("Feito. Vê o chat.");
    expect(resumirResposta("# Título\n- um ponto")).toBe("Título um ponto");
  });

  it("keeps two sentences out of three", () => {
    expect(resumirResposta("Uma. Duas! Três?")).toBe("Uma. Duas…");
  });

  it("cuts at 220 characters with an ellipsis", () => {
    const resumo = resumirResposta(`${"a".repeat(300)}.`);
    expect(resumo).toHaveLength(220);
    expect(resumo.endsWith("…")).toBe(true);
  });
});

describe("primeiraFrase", () => {
  it("takes the first sentence, cut to the maximum", () => {
    expect(primeiraFrase("Checkout corrigido. O MB Way já paga.")).toBe("Checkout corrigido.");
    expect(primeiraFrase("abc def", 4)).toBe("abc…");
  });
});

describe("rotuloDaTecla", () => {
  const ptPT: MessageResolver = ((
    message: Parameters<typeof mSource>[0],
    variables?: Parameters<typeof mSource>[1],
  ) => {
    const resolved = mSource(message, variables);
    return resolved === "Space" ? "Espaço" : resolved;
  }) as MessageResolver;

  it("names the shortcut per platform in the UI language", () => {
    expect(rotuloDaTecla({ accelerator: "Alt+Space", platform: "darwin" }, ptPT)).toBe("⌥ Espaço");
    expect(rotuloDaTecla({ accelerator: "Control+Alt+Space", platform: "win32" }, ptPT)).toBe(
      "Ctrl+Alt+Espaço",
    );
    expect(rotuloDaTecla({ accelerator: "Control+Alt+Space", platform: "linux" })).toBe(
      "Ctrl+Alt+Space",
    );
  });
});

describe("fecharAoPerderFoco", () => {
  it("closes only with an empty line and no dictation", () => {
    expect(fecharAoPerderFoco({ texto: "  ", aGravar: false })).toBe(true);
    expect(fecharAoPerderFoco({ texto: "olá", aGravar: false })).toBe(false);
    expect(fecharAoPerderFoco({ texto: "", aGravar: true })).toBe(false);
  });
});

describe("ultimasMensagens", () => {
  let posicao = 0;
  const linha = (item: Record<string, unknown>) =>
    ({ position: posicao++, item }) as unknown as ThreadStructureVisibleTurnItem;
  const dono = (messageId: string, text: string, createdBy = "user") =>
    linha({ id: `i-${messageId}`, type: "user_message", messageId, text, createdBy });
  const joca = (messageId: string, streaming = false) =>
    linha({ id: `i-${messageId}`, type: "assistant_message", messageId, streaming });

  it("returns the owner's last message and JOCA's last finished reply", () => {
    expect(
      ultimasMensagens([dono("u1", "olá"), joca("a1"), dono("s1", "lembrete", "system")]),
    ).toEqual({ dono: "olá", jocaItemId: "i-a1", jocaMessageId: "a1" });
  });

  it("skips a reply still being written", () => {
    expect(ultimasMensagens([joca("a1"), dono("u1", "olá"), joca("a2", true)])).toEqual({
      dono: "olá",
      jocaItemId: "i-a1",
      jocaMessageId: "a1",
    });
  });

  it("with depoisDe, ignores replies from before the sent message", () => {
    expect(ultimasMensagens([dono("u0", "antes"), joca("a0"), dono("u1", "agora")], "u1")).toEqual({
      dono: "agora",
      jocaItemId: null,
      jocaMessageId: null,
    });
    expect(
      ultimasMensagens([dono("u0", "antes"), joca("a0"), dono("u1", "agora"), joca("a1")], "u1"),
    ).toEqual({ dono: "agora", jocaItemId: "i-a1", jocaMessageId: "a1" });
  });
});
