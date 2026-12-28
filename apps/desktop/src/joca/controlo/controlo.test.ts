import type { JocaControlOwner, JocaControlSession, JocaOverlaySession } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { criarCamada } from "./camada.ts";
import {
  criarControlo,
  DESCANSO_MS,
  FICAM_MS,
  QUIETO_MS,
  SEGURA_MS,
  SEM_ORDENS,
} from "./controlo.ts";
import { type Desenho, porMonitor } from "./desenho.ts";
import { forcarDriver } from "./matarDriver.ts";

const sessao: JocaControlSession = {
  sessionId: "s1",
  threadId: "t1",
  name: "Ana",
  asked: null,
  target: { app: "Bloco de notas", windowId: 42 },
};

const MONITOR = { x: 0, y: 0, width: 1920, height: 1048, scale: 1, primary: true };

function ambiente(registado = true, inicial: JocaControlOwner = SEM_ORDENS, semArrumador = false) {
  let dono = inicial;
  const linhas: JocaOverlaySession[] = [];
  const passos: string[] = [];
  const vigias: Array<() => void> = [];
  const tela: Array<ReadonlyArray<Desenho>> = [];
  const cliques: boolean[] = [];
  /** Os chats com quem a pessoa pediu para falar. */
  const falas: string[] = [];
  const estado = {
    agora: 0,
    donoMexeu: false,
    discoCheio: false,
    toque: 1 as number | undefined,
    registado,
    atalhoRebenta: false,
    matarRebenta: false,
    /** O que se sabe do serviço depois de o mandar sair. */
    saiu: true,
    lugar: "aqui" as string | null | undefined,
    ilegivel: false,
    fechadas: [] as number[],
    /** As janelas que estão noutro sítio que não `lugar`. */
    lugares: new Map<number, string | null>(),
  };
  /** O que se fez às janelas, por ordem, e o que se vigiou da última vez. */
  const arrumacoes: string[] = [];
  const vigiadas: Array<ReadonlyArray<number>> = [];
  const controlo = criarControlo(
    {
      registarParar: async () => {
        if (estado.atalhoRebenta) throw new Error("atalho");
        return { registado: estado.registado, rotulo: "Ctrl+Alt+Shift+Esc" };
      },
      largarParar: () => passos.push("largar"),
      ler: () => dono,
      escrever: (_ficheiro, novo) => {
        if (estado.discoCheio) throw new Error("ENOSPC");
        dono = novo;
        passos.push("escrever");
      },
      matarDriver: () => {
        if (estado.matarRebenta) throw new Error("matar");
        passos.push("matar");
        return Promise.resolve(estado.saiu);
      },
      pids: () => [101, 102],
      ultimoToque: () => estado.toque,
      hora: () => 1_000_000 + estado.agora,
      mostrar: (linha) => linhas.push(linha),
      riscar: (desenhos) => tela.push(desenhos),
      lugarDaJanela: (janela) => {
        const outro = estado.lugares.get(janela);
        return outro === undefined ? estado.lugar : outro;
      },
      falar: (threadId) => falas.push(threadId),
      passarCliques: (passam) => cliques.push(passam),
      donoNaJanela: (janelas) => {
        vigiadas.push(janelas);
        return estado.donoMexeu;
      },
      arrumador: semArrumador
        ? undefined
        : {
            guardar: (janela) => {
              if (estado.ilegivel) return null;
              arrumacoes.push(`guardar ${janela}`);
              // O sítio de onde veio viaja na colocação, para se ver qual é reposto.
              const colocacao = Buffer.from(String(estado.lugar));
              return {
                janela,
                processo: 1,
                estado: estado.lugar === null ? "minimizada" : "normal",
                x: 0,
                y: 0,
                largura: 1,
                altura: 1,
                colocacao,
              };
            },
            soltar: (janela) => void arrumacoes.push(`soltar ${janela}`),
            existe: ({ janela }) => !estado.fechadas.includes(janela),
            repor: ({ janela, colocacao }) =>
              void arrumacoes.push(`repor ${janela} para ${colocacao.toString()}`),
          },
      monitores: () => [MONITOR],
      repetir: (fn) => {
        vigias.push(fn);
        return () => {};
      },
      agora: () => estado.agora,
      portugues: () => true,
    },
    "ordens.json",
  );
  /** Passa o tempo de todos os relógios ligados. */
  const tic = () => [...vigias].forEach((vigia) => vigia());
  return {
    controlo,
    passos,
    vigias,
    tic,
    estado,
    linhas,
    tela,
    cliques,
    falas,
    arrumacoes,
    vigiadas,
    ler: () => dono,
  };
}

const pedido = { ownerFile: "ordens.json", sessions: [sessao] };

describe("controlo do computador", () => {
  it("«Parar» grava a ordem antes de matar o serviço, para nada em espera correr", async () => {
    const { controlo, passos, ler } = ambiente();
    await controlo.receber(pedido);
    passos.length = 0;
    controlo.parar();
    expect(passos.slice(0, 2)).toEqual(["escrever", "matar"]);
    expect(ler()).toMatchObject({ stops: 1, stopped: true });
    controlo.retomar();
    expect(ler()).toMatchObject({ stops: 1, stopped: false });
  });

  it("depois de reiniciar, o «Parado» continua a ter como retomar", async () => {
    const { controlo, linhas } = ambiente(true, { ...SEM_ORDENS, stops: 1, stopped: true });
    // O que o servidor manda ao arrancar.
    await controlo.receber({ ownerFile: "ordens.json", sessions: [] });
    const botoes = linhas.at(-1)?.view.buttons ?? [];
    expect(botoes.map(({ action }) => action)).toEqual(["retomar"]);
    controlo.carregar(linhas.at(-1)!.sessionId, "retomar");
    expect(controlo.parado()).toBe(false);
  });

  it("sem o atalho registado não deixa começar", async () => {
    const { controlo } = ambiente(false);
    expect(await controlo.receber(pedido)).toMatchObject({
      ready: false,
      reason: "shortcut",
      shortcut: "Ctrl+Alt+Shift+Esc",
    });
    controlo.pararSeHouver();
    expect(controlo.parado()).toBe(false);
  });

  it("pára enquanto o dono mexe na janela e continua depois de ele descansar", async () => {
    const { controlo, vigias, estado, ler } = ambiente();
    await controlo.receber(pedido);
    estado.donoMexeu = true;
    vigias[0]?.();
    expect(ler().paused).toBe(true);
    estado.donoMexeu = false;
    estado.agora = DESCANSO_MS - 1;
    vigias[0]?.();
    expect(ler().paused).toBe(true);
    estado.agora = DESCANSO_MS;
    vigias[0]?.();
    expect(ler().paused).toBe(false);
  });

  it("«Travar tudo» corta o que corre sem ficar preso em «Parado»", async () => {
    const { controlo, passos, ler } = ambiente();
    await controlo.receber(pedido);
    passos.length = 0;
    await controlo.receber({ ...pedido, halt: true });
    expect(passos).toContain("matar");
    expect(ler()).toMatchObject({ stops: 1, stopped: false });
  });

  it("a escolha de «Em conjunto» é da pessoa e fica no chat, até o turno acabar", async () => {
    const { controlo, linhas, ler } = ambiente();
    await controlo.receber({
      ...pedido,
      sessions: [{ ...sessao, asked: { mode: "together", clicks: 0 } }],
    });
    // O agente só pediu: a linha mostra o pedido e nada muda até a pessoa carregar.
    expect(linhas.at(-1)?.view.detail).toContain("Pede para trabalhar em conjunto");
    expect(ler().modes).toEqual({});
    controlo.carregar("control:s1", "modo");
    expect(ler().modes).toEqual({ t1: "together" });
    // O agente fechou e voltou a abrir: outra sessão, o mesmo chat.
    await controlo.receber({ ...pedido, sessions: [{ ...sessao, sessionId: "s2" }] });
    expect(linhas.at(-1)?.view.detail).toContain("Em conjunto");
    await controlo.receber({ ownerFile: "ordens.json", sessions: [], ended: ["t1"] });
    expect(ler().modes).toEqual({});
  });

  it("«Parar» vale mesmo com o disco a recusar, e insiste até ficar gravado", async () => {
    const { controlo, linhas, passos, vigias, estado, ler } = ambiente();
    await controlo.receber(pedido);
    estado.discoCheio = true;
    controlo.parar();
    expect(controlo.parado()).toBe(true);
    expect(linhas.at(-1)?.view.title).toBe("Parado por ti");
    expect(linhas.at(-1)?.view.detail).toContain("problema");
    expect(await controlo.receber(pedido)).toMatchObject({ ready: false, reason: "file" });
    passos.length = 0;
    vigias.at(-1)?.();
    expect(passos).toContain("matar");
    estado.discoCheio = false;
    vigias.at(-1)?.();
    expect(ler()).toMatchObject({ stopped: true, stops: 1 });
    expect(linhas.at(-1)?.view.detail).not.toContain("problema");
  });

  it("«Parar» diz quando não sabe se a ação a meio parou, até a pessoa retomar", async () => {
    const falhas: ReadonlyArray<(estado: ReturnType<typeof ambiente>["estado"]) => void> = [
      (estado) => void (estado.saiu = false),
      (estado) => void (estado.matarRebenta = true),
    ];
    for (const falhar of falhas) {
      const { controlo, linhas, estado, ler } = ambiente();
      await controlo.receber(pedido);
      falhar(estado);
      controlo.carregar("control:s1", "parar");
      await Promise.resolve();
      expect(ler()).toMatchObject({ stops: 1, stopped: true });
      expect(linhas.at(-1)?.view.title).toContain("pode não ter parado");
      controlo.retomar();
      expect(linhas.at(-1)?.view.title).toBe("Ana está a usar o computador");
      expect(linhas.at(-1)?.view.detail).not.toContain("pode não ter parado");
    }
  });

  it("«Em conjunto» que o disco recusa não muda nada e diz-o", async () => {
    const { controlo, linhas, vigias, estado, ler } = ambiente();
    await controlo.receber(pedido);
    estado.discoCheio = true;
    controlo.carregar("control:s1", "modo");
    expect(ler().modes).toEqual({});
    expect(linhas.at(-1)?.view.detail).toContain("Não ficou gravado");
    estado.discoCheio = false;
    vigias.at(-1)?.();
    expect(linhas.at(-1)?.view.detail).not.toContain("Não ficou gravado");
    controlo.carregar("control:s1", "modo");
    expect(ler().modes).toEqual({ t1: "together" });
  });

  it("sem conseguir gravar, nada deixa o agente avançar", async () => {
    const { controlo, estado, ler } = ambiente(true, { ...SEM_ORDENS, stopped: true });
    estado.discoCheio = true;
    controlo.retomar();
    expect(controlo.parado()).toBe(true);
    expect(await controlo.receber(pedido)).toMatchObject({ ready: false, reason: "file" });
    estado.discoCheio = false;
    expect(ler().stopped).toBe(true);
  });

  it("ao abrir a app, o «Parado» vê-se e a pausa da vez anterior acaba", () => {
    const { controlo, linhas, ler } = ambiente(true, {
      ...SEM_ORDENS,
      stops: 1,
      stopped: true,
      paused: true,
      modes: { t1: "together" },
    });
    controlo.arrancar();
    expect(linhas.at(-1)?.view.title).toBe("Parado por ti");
    expect(ler()).toMatchObject({ stopped: true, paused: false, modes: {} });
  });

  it("uma pausa acaba quando já ninguém usa o computador", async () => {
    const { controlo, vigias, estado, ler } = ambiente();
    await controlo.receber(pedido);
    estado.donoMexeu = true;
    vigias[0]?.();
    await controlo.receber({ ownerFile: "ordens.json", sessions: [] });
    expect(ler().paused).toBe(false);
  });

  const rato = (step: "take" | "act" | "rest" | "release") => ({
    ...pedido,
    mouse: { step, threadId: "t1", windowId: 42 },
  });

  /** Empresta o rato como o servidor faz: pede, espera que o dono o largue e volta a pedir. */
  const emprestar = async ({ controlo, estado }: ReturnType<typeof ambiente>) => {
    await controlo.receber(pedido);
    expect(await controlo.receber(rato("take"))).toMatchObject({ ready: false, reason: "busy" });
    estado.agora += QUIETO_MS;
    expect(await controlo.receber(rato("take"))).toMatchObject({ ready: true });
  };

  it("empresta o rato por 30 s, só depois de o dono o largar, e tira-o sozinho", async () => {
    const teste = ambiente();
    const { controlo, vigias, estado, linhas, ler } = teste;
    await emprestar(teste);
    expect(ler().mouse).toEqual({
      threadId: "t1",
      windowId: 42,
      until: 1_000_000 + QUIETO_MS + 30_000,
    });
    expect(linhas.at(-1)?.view.title).toBe("Ana está com o teu rato");
    // Enquanto o agente age, o que ele injeta não conta como a pessoa.
    await controlo.receber(rato("act"));
    estado.toque = 2;
    vigias.at(-1)?.();
    expect(await controlo.receber(rato("rest"))).toMatchObject({ ready: true });
    estado.agora += 30_000;
    vigias.at(-1)?.();
    expect(ler().mouse).toBeNull();
  });

  it("se a pessoa mexer no rato, o empréstimo acaba", async () => {
    const teste = ambiente();
    const { controlo, estado, ler } = teste;
    await emprestar(teste);
    estado.toque = 2;
    expect(await controlo.receber(rato("act"))).toMatchObject({ ready: false, reason: "mouse" });
    expect(ler().mouse).toBeNull();
  });

  it("«Parar» tira o rato e corta a ação a meio", async () => {
    const teste = ambiente();
    const { controlo, passos, ler } = teste;
    await emprestar(teste);
    await controlo.receber(rato("act"));
    passos.length = 0;
    controlo.parar();
    expect(ler().mouse).toBeNull();
    expect(passos).toContain("matar");
    expect(await controlo.receber(rato("take"))).toMatchObject({ ready: false, reason: "mouse" });
  });

  it("não empresta o rato onde não se sabe se a pessoa mexeu", async () => {
    const { controlo, estado, ler } = ambiente();
    estado.toque = undefined;
    await controlo.receber(pedido);
    expect(await controlo.receber(rato("take"))).toMatchObject({ ready: false, reason: "mouse" });
    expect(ler().mouse).toBeUndefined();
  });

  it("um empréstimo que o disco recusou não aparece quando o disco volta", async () => {
    const { controlo, vigias, estado, ler } = ambiente();
    await controlo.receber(pedido);
    await controlo.receber(rato("take"));
    estado.agora += QUIETO_MS;
    estado.discoCheio = true;
    expect(await controlo.receber(rato("take"))).toMatchObject({ ready: false, reason: "mouse" });
    estado.discoCheio = false;
    vigias.at(-1)?.();
    expect(ler().mouse ?? null).toBeNull();
  });

  const marks = [
    {
      kind: "box" as const,
      points: [
        { x: 1, y: 2 },
        { x: 30, y: 40 },
      ],
    },
  ];
  const risco = { threadId: "t1", cursor: { x: 10, y: 20 }, marks };

  it("o cursor e os desenhos só se veem em conjunto, ou quando a pessoa os pediu", async () => {
    const { controlo, tela } = ambiente();
    await controlo.receber({ ...pedido, draw: risco });
    // À parte: nada por cima do trabalho da pessoa.
    expect(tela).toEqual([]);
    await controlo.receber({ ...pedido, draw: { threadId: "t1", marks, asked: true } });
    expect(tela.at(-1)).toEqual([{ nome: "Ana", marks }]);
    controlo.carregar("control:s1", "modo");
    expect(tela.at(-1)).toEqual([{ nome: "Ana", cursor: risco.cursor, marks }]);
  });

  const fim = { ownerFile: "ordens.json", sessions: [], ended: ["t1"] };
  const desenhado = { ...risco, windowId: 42 };

  /** Um chat desenhou, a pessoa via, e a resposta acabou. */
  const acabada = async () => {
    const teste = ambiente();
    await teste.controlo.receber(pedido);
    teste.controlo.carregar("control:s1", "modo");
    await teste.controlo.receber({ ...pedido, draw: desenhado });
    await teste.controlo.receber(fim);
    return teste;
  };
  const ficou = [{ nome: "Ana", marks }];

  it("depois da resposta o cursor sai, os desenhos ficam e a linha passa a «Limpar»", async () => {
    const { controlo, tela, linhas, ler } = await acabada();
    expect(tela.at(-1)).toEqual(ficou);
    // A mesma linha da janela pequena, no sítio onde estava o «Parar».
    expect(linhas.at(-1)).toMatchObject({ sessionId: "control:s1", modes: ["control"] });
    expect(linhas.at(-1)?.view.buttons?.map(({ action }) => action)).toEqual(["limpar"]);
    // O modo do chat acabou com o turno, e outro pedido do servidor não leva os desenhos.
    expect(ler().modes).toEqual({});
    await controlo.receber({ ownerFile: "ordens.json", sessions: [] });
    expect(tela.at(-1)).toEqual(ficou);
  });

  it("os desenhos que ficaram saem quando a pessoa já não precisa deles", async () => {
    type Teste = Awaited<ReturnType<typeof acabada>>;
    const saidas: ReadonlyArray<readonly [string, (teste: Teste) => unknown]> = [
      ["«Limpar»", ({ controlo }) => controlo.carregar("control:s1", "limpar")],
      ["«Parar»", ({ controlo }) => controlo.parar()],
      ["«Travar tudo» do ícone", ({ controlo }) => controlo.pararSeHouver()],
      ["«Travar tudo» do servidor", ({ controlo }) => controlo.receber({ ...fim, halt: true })],
      ["uma mensagem", ({ controlo }) => controlo.receber({ ...fim, ended: [], clear: ["t1"] })],
      ["o servidor sai", ({ controlo }) => controlo.semServidor()],
      [
        "a janela muda",
        ({ estado, tic }) => {
          estado.lugar = "ali";
          tic();
        },
      ],
      [
        "a janela fecha",
        ({ estado, tic }) => {
          estado.lugar = null;
          tic();
        },
      ],
      [
        "passa um minuto",
        ({ estado, tic }) => {
          estado.agora += FICAM_MS;
          tic();
        },
      ],
    ];
    for (const [nome, sair] of saidas) {
      const teste = await acabada();
      // Antes do minuto, e sem nada mudar, continuam.
      teste.estado.agora += FICAM_MS - 1;
      teste.tic();
      expect(teste.tela.at(-1), nome).toEqual(ficou);
      await sair(teste);
      expect(teste.tela.at(-1), nome).toEqual([]);
      expect(teste.linhas.filter((l) => l.sessionId === "control:s1").at(-1)?.modes, nome).toEqual(
        [],
      );
    }
  });

  it("a pausa de outro chat não leva o que já ficou", async () => {
    const teste = await acabada();
    const { controlo, estado, tic, tela, ler } = teste;
    await controlo.receber({
      ...pedido,
      sessions: [{ ...sessao, sessionId: "s2", threadId: "t2", name: "Rui" }],
    });
    estado.donoMexeu = true;
    tic();
    expect(ler().paused).toBe(true);
    expect(tela.at(-1)).toEqual(ficou);
  });

  it("o que a pessoa não via em «À parte» não aparece quando a resposta acaba", async () => {
    const { controlo, tela } = ambiente();
    await controlo.receber(pedido);
    await controlo.receber({ ...pedido, draw: desenhado });
    await controlo.receber(fim);
    expect(tela).toEqual([]);
  });

  it("uma janela que muda a meio da resposta leva os desenhos, não o cursor", async () => {
    const { controlo, tela, estado, tic } = ambiente();
    await controlo.receber(pedido);
    controlo.carregar("control:s1", "modo");
    await controlo.receber({ ...pedido, draw: desenhado });
    estado.lugar = "ali";
    tic();
    expect(tela.at(-1)).toEqual([{ nome: "Ana", cursor: risco.cursor, marks: [] }]);
  });

  it("«Parar», a pausa, o fim do controlo e o servidor sair apagam o que está no ecrã", async () => {
    const apagar: ReadonlyArray<(teste: ReturnType<typeof ambiente>) => unknown> = [
      ({ controlo }) => controlo.parar(),
      ({ estado, vigias }) => {
        estado.donoMexeu = true;
        vigias[0]?.();
      },
      // O agente largou o computador a meio da resposta.
      ({ controlo }) => controlo.receber({ ownerFile: "ordens.json", sessions: [] }),
      ({ controlo }) => controlo.receber({ ...pedido, halt: true }),
      ({ controlo }) => controlo.semServidor(),
    ];
    for (const fim of apagar) {
      const teste = ambiente();
      await teste.controlo.receber(pedido);
      teste.controlo.carregar("control:s1", "modo");
      await teste.controlo.receber({ ...pedido, draw: risco });
      expect(teste.tela.at(-1)).toHaveLength(1);
      await fim(teste);
      expect(teste.tela.at(-1)).toEqual([]);
    }
  });

  it("«pára» por voz faz o mesmo que o botão, e sem ninguém a mexer não prende nada", async () => {
    const semNinguem = ambiente();
    expect(semNinguem.controlo.porVoz("stop")).toBe(false);
    expect(semNinguem.ler().stopped).toBe(false);

    const { controlo, passos, linhas, ler } = ambiente();
    await controlo.receber(pedido);
    passos.length = 0;
    expect(controlo.porVoz("stop")).toBe(true);
    expect(passos.slice(0, 2)).toEqual(["escrever", "matar"]);
    expect(ler()).toMatchObject({ stops: 1, stopped: true });
    expect(linhas.at(-1)?.view.title).toBe("Parado por ti");
  });

  it("uma frase a caminho segura o agente até chegar, sem esconder o que ele mostra", async () => {
    const { controlo, linhas, tela, tic, estado, ler } = ambiente();
    expect(controlo.porVoz("hold")).toBe(false);
    expect(ler().paused).toBe(false);

    await controlo.receber(pedido);
    controlo.carregar("control:s1", "modo");
    await controlo.receber({ ...pedido, draw: risco });
    expect(controlo.porVoz("hold")).toBe(true);
    expect(ler().paused).toBe(true);
    expect(linhas.at(-1)?.view.title).toBe("Em pausa: a ouvir-te");
    expect(tela.at(-1)).toHaveLength(1);
    controlo.porVoz("release");
    expect(ler().paused).toBe(false);

    // Uma página que morre a meio não deixa o agente preso.
    controlo.porVoz("hold");
    estado.agora = SEGURA_MS - 1;
    tic();
    expect(ler().paused).toBe(true);
    estado.agora = SEGURA_MS;
    tic();
    expect(ler().paused).toBe(false);
  });

  it("o «Parar» a meio de uma frase não deixa o computador em pausa depois de retomar", async () => {
    const { controlo, ler, tic } = ambiente();
    await controlo.receber(pedido);
    controlo.porVoz("hold");
    controlo.parar();
    // Outra frase com o computador já parado.
    controlo.porVoz("hold");
    controlo.retomar();
    tic();
    expect(ler()).toMatchObject({ stopped: false, paused: false });
  });

  it("o botão «Falar» só existe em conjunto e abre a conversa com esse chat", async () => {
    const { controlo, linhas, falas } = ambiente();
    await controlo.receber(pedido);
    const botoes = () => linhas.at(-1)?.view.buttons?.map(({ action }) => action);
    expect(botoes()).toEqual(["parar", "modo"]);
    controlo.carregar("control:s1", "modo");
    expect(botoes()).toEqual(["parar", "modo", "falar"]);
    controlo.carregar("control:s1", "falar");
    expect(falas).toEqual(["t1"]);
  });

  it("com o rato emprestado, os botões da app deixam passar os cliques", async () => {
    const teste = ambiente();
    await emprestar(teste);
    expect(teste.cliques).toEqual([true]);
    await teste.controlo.receber(rato("release"));
    expect(teste.cliques).toEqual([true, false]);
    await emprestar(teste);
    teste.controlo.parar();
    expect(teste.cliques.at(-1)).toBe(false);
  });

  it("acabe o empréstimo como acabar, os botões da app voltam a apanhar cliques", async () => {
    type Teste = ReturnType<typeof ambiente>;
    const saidas: ReadonlyArray<readonly [string, (teste: Teste) => unknown]> = [
      ["o servidor sai", ({ controlo }) => controlo.semServidor()],
      [
        "o disco recusa antes do fim da ação",
        async ({ controlo, estado }) => {
          estado.discoCheio = true;
          // Uma ordem qualquer que o disco recusa deixa a escrita por fazer.
          controlo.carregar("control:s1", "modo");
          await controlo.receber(rato("rest"));
        },
      ],
      [
        "o atalho deixa de se registar",
        async ({ controlo, estado }) => {
          estado.registado = false;
          await controlo.receber(rato("rest"));
        },
      ],
      [
        "um erro a meio",
        async ({ controlo, estado }) => {
          estado.atalhoRebenta = true;
          await expect(controlo.receber(rato("rest"))).rejects.toThrow("atalho");
        },
      ],
      [
        "o serviço não se deixa matar",
        ({ controlo, estado }) => {
          estado.matarRebenta = true;
          controlo.parar();
        },
      ],
      ["a app fecha", ({ controlo }) => controlo.fechar()],
      ["Parar", ({ controlo }) => controlo.parar()],
      ["Travar tudo", ({ controlo }) => controlo.receber({ ...pedido, halt: true })],
      ["ninguém usa", ({ controlo }) => controlo.receber({ ...pedido, sessions: [] })],
      [
        "o tempo acaba",
        ({ estado, vigias }) => {
          estado.agora += 30_000;
          vigias.at(-1)?.();
        },
      ],
    ];
    for (const [nome, sair] of saidas) {
      const teste = ambiente();
      await emprestar(teste);
      await teste.controlo.receber(rato("act"));
      await sair(teste);
      expect(teste.cliques, nome).toEqual([true, false]);
    }
  });

  describe("janelas arrumadas", () => {
    const arrumar = (windowId = 42) => ({
      ...pedido,
      arrange: { threadId: "t1", windowId, pid: 1 },
    });
    const arrumada = (windowId = 42) => ({ ...pedido, arranged: { threadId: "t1", windowId } });
    const repostas = (passos: ReadonlyArray<string>) =>
      passos.filter((passo) => passo.startsWith("repor"));
    const acabou = { ownerFile: "ordens.json", sessions: [], ended: ["t1"] };
    const OFERTA = "control:windows:s1";
    /** O que a linha mostra por último: os botões, ou nada quando saiu. */
    const botoesDe = (linhas: ReadonlyArray<JocaOverlaySession>, id: string) =>
      linhas
        .findLast(({ sessionId }) => sessionId === id)
        ?.view.buttons?.map(({ action }) => action) ?? [];
    /** Um chat que a pessoa já pôs «Em conjunto». */
    async function emConjunto(a = ambiente()) {
      await a.controlo.receber(pedido);
      a.controlo.carregar("control:s1", "modo");
      return a;
    }

    it("guarda cada janela antes de a mexer e a pessoa repõe-as uma vez, depois da resposta", async () => {
      const { controlo, arrumacoes, linhas, estado } = await emConjunto();
      expect(await controlo.receber(arrumar())).toMatchObject({
        ready: true,
        monitors: [MONITOR],
      });
      expect(arrumacoes).toEqual(["guardar 42", "soltar 42"]);
      // A meio do trabalho não há botão: «Parar» vem primeiro.
      expect(botoesDe(linhas, OFERTA)).toEqual([]);
      estado.lugar = "onde o agente a deixou";
      // Segunda vez na mesma resposta: o «como estava» continua a ser o primeiro.
      await controlo.receber(arrumar());
      await controlo.receber(acabou);
      expect(botoesDe(linhas, OFERTA)).toEqual(["repor", "deixar"]);
      controlo.carregar(OFERTA, "repor");
      controlo.carregar(OFERTA, "repor");
      expect(arrumacoes.filter((passo) => passo.startsWith("repor"))).toEqual([
        "repor 42 para aqui",
      ]);
      expect(botoesDe(linhas, OFERTA)).toEqual([]);
    });

    it("depois de a pessoa a mexer, «como estava» é onde ela a pôs", async () => {
      const { controlo, arrumacoes, estado } = await emConjunto();
      await controlo.receber(arrumar());
      estado.lugar = "do agente";
      await controlo.receber(acabou);
      estado.lugar = "da pessoa";
      await controlo.receber(pedido);
      controlo.carregar("control:s1", "modo");
      await controlo.receber(arrumar());
      await controlo.receber(acabou);
      controlo.carregar(OFERTA, "repor");
      expect(arrumacoes.at(-1)).toBe("repor 42 para da pessoa");
    });

    it("um «Parar» antes de a janela sair de minimizada não perde a oferta de a repor", async () => {
      const { controlo, arrumacoes, linhas, estado, tic } = await emConjunto();
      estado.lugar = null;
      await controlo.receber(arrumar());
      controlo.parar();
      tic();
      expect(botoesDe(linhas, OFERTA)).toEqual(["repor", "deixar"]);
      estado.lugar = "restaurada";
      tic();
      controlo.carregar(OFERTA, "repor");
      expect(repostas(arrumacoes)).toEqual(["repor 42 para null"]);
    });

    it("só repõe as janelas que continuam onde o agente as deixou", async () => {
      const { controlo, arrumacoes, linhas, estado, tic } = await emConjunto();
      for (const windowId of [42, 43, 44]) await controlo.receber(arrumar(windowId));
      await controlo.receber(acabou);
      // A pessoa muda uma de sítio e minimiza outra.
      estado.lugares.set(43, "onde a pessoa a pôs").set(44, null);
      controlo.carregar(OFERTA, "repor");
      expect(repostas(arrumacoes)).toEqual(["repor 42 para aqui"]);

      await controlo.receber(pedido);
      controlo.carregar("control:s1", "modo");
      await controlo.receber(arrumar());
      await controlo.receber(acabou);
      expect(botoesDe(linhas, OFERTA)).toEqual(["repor", "deixar"]);
      estado.lugar = "onde a pessoa a pôs";
      tic();
      expect(botoesDe(linhas, OFERTA)).toEqual([]);
    });

    it("o que a pessoa mexe depois de «Parar», ou com o agente ainda a trabalhar, fica", async () => {
      // Onde o agente a deixou anota-se logo, não só quando o chat larga o computador.
      const paragens: ReadonlyArray<(a: ReturnType<typeof ambiente>) => unknown> = [
        ({ controlo }) => controlo.parar(),
        ({ controlo }) => controlo.semServidor(),
        ({ controlo }) => controlo.receber(arrumada()),
      ];
      for (const parar of paragens) {
        const teste = await emConjunto();
        const { controlo, arrumacoes, estado } = teste;
        await controlo.receber(arrumar());
        await parar(teste);
        estado.lugar = "onde a pessoa a pôs";
        await controlo.receber(acabou);
        controlo.carregar(OFERTA, "repor");
        expect(repostas(arrumacoes)).toEqual([]);
      }
    });

    it("não se mexe em «À parte», numa janela que não se lê, nem onde não se pode repor", async () => {
      const aParte = ambiente();
      await aParte.controlo.receber(pedido);
      expect(await aParte.controlo.receber(arrumar())).toMatchObject({
        ready: false,
        reason: "window",
      });
      const ilegivel = await emConjunto();
      ilegivel.estado.ilegivel = true;
      expect(await ilegivel.controlo.receber(arrumar())).toMatchObject({ reason: "window" });
      const semRepor = await emConjunto(ambiente(true, SEM_ORDENS, true));
      expect(await semRepor.controlo.receber(pedido)).toMatchObject({ monitors: [] });
      expect(await semRepor.controlo.receber(arrumar())).toMatchObject({ reason: "window" });
      expect([...aParte.arrumacoes, ...ilegivel.arrumacoes]).toEqual([]);
    });

    it("«Parar» deixa repor, e sem janelas a oferta sai sozinha", async () => {
      const { controlo, linhas, estado, tic } = await emConjunto();
      await controlo.receber(arrumar());
      controlo.parar();
      expect(botoesDe(linhas, OFERTA)).toEqual(["repor", "deixar"]);
      estado.fechadas = [42];
      tic();
      expect(botoesDe(linhas, OFERTA)).toEqual([]);
    });

    it("«Deixar assim» tira a oferta sem mexer em nada", async () => {
      const { controlo, linhas, arrumacoes } = await emConjunto();
      await controlo.receber(arrumar());
      await controlo.receber(acabou);
      controlo.carregar(OFERTA, "deixar");
      expect(botoesDe(linhas, OFERTA)).toEqual([]);
      expect(arrumacoes.some((passo) => passo.startsWith("repor"))).toBe(false);
    });

    it("a pessoa a pegar numa janela já arrumada também o pára", async () => {
      const { controlo, vigiadas, estado, tic, ler } = await emConjunto();
      await controlo.receber(arrumar());
      await controlo.receber({
        ...pedido,
        sessions: [{ ...sessao, target: { app: "Calculadora", windowId: 43 } }],
      });
      estado.donoMexeu = true;
      tic();
      expect(vigiadas.at(-1)).toEqual([43, 42]);
      expect(ler().paused).toBe(true);
    });
  });

  it("um monitor desligado leva a sua camada e os outros voltam a ser calculados", () => {
    const ouvintes = new Map<string, () => void>();
    let monitores = [
      { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } },
      { id: 2, bounds: { x: 800, y: 0, width: 800, height: 600 } },
    ];
    const janelas: Array<{ x: number; fechada: boolean }> = [];
    class Janela {
      readonly estado: (typeof janelas)[number];
      constructor({ x }: { readonly x: number }) {
        this.estado = { x, fechada: false };
        janelas.push(this.estado);
      }
      readonly webContents = { once: () => {} };
      setAlwaysOnTop() {}
      setIgnoreMouseEvents() {}
      setContentProtection() {}
      setBounds({ x }: { readonly x: number }) {
        this.estado.x = x;
      }
      loadURL = async () => {};
      isDestroyed() {
        return this.estado.fechada;
      }
      destroy() {
        this.estado.fechada = true;
      }
    }
    const camada = criarCamada("linux", () => {}, {
      falhou: (cause) => {
        throw cause;
      },
      electron: {
        BrowserWindow: Janela,
        screen: {
          getAllDisplays: () => monitores,
          on: (evento: string, ouvinte: () => void) => void ouvintes.set(evento, ouvinte),
          off: (evento: string) => void ouvintes.delete(evento),
        },
      } as never,
    });
    const cursor = (x: number) => ({ nome: "Ana", cursor: { x, y: 10 }, marks: [] });
    camada.mostrar([cursor(10), cursor(900)]);
    expect(janelas).toHaveLength(2);
    monitores = monitores.slice(0, 1);
    ouvintes.get("display-removed")?.();
    expect(janelas.map(({ fechada }) => fechada)).toEqual([false, true]);
    // O que sobra muda de sítio: a camada dele vai atrás.
    monitores = [{ id: 1, bounds: { x: -40, y: 0, width: 800, height: 600 } }];
    ouvintes.get("display-metrics-changed")?.();
    expect(janelas[0]).toEqual({ x: -40, fechada: false });
    camada.destruir();
    expect(ouvintes.size).toBe(0);
  });

  it("a etiqueta sabe qual é a janela desenhada, nas unidades do monitor", () => {
    const porId = porMonitor(
      [
        {
          nome: "Ana",
          marks: [{ kind: "note", points: [{ x: 2070, y: 150 }], label: "aqui" }],
          bounds: { x: 1920, y: 0, width: 600, height: 300 },
        },
      ],
      [{ id: 2, bounds: { x: 1920, y: 0, width: 1706, height: 960 } }],
      ({ x, y }) => ({ x: 1920 + (x - 1920) / 1.5, y: y / 1.5 }),
    );
    expect(porId.get(2)?.[0]?.janela).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });

  it("cada traço cai no monitor certo, com escalas diferentes", () => {
    // O segundo monitor está a 150 %: começa nos 1920 píxeis e mede 1706x960 para as janelas.
    const monitores = [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, bounds: { x: 1920, y: 0, width: 1706, height: 960 } },
    ];
    const paraDip = ({ x, y }: { readonly x: number; readonly y: number }) =>
      x < 1920 ? { x, y } : { x: 1920 + (x - 1920) / 1.5, y: y / 1.5 };
    const porId = porMonitor(
      [
        {
          nome: "Ana",
          cursor: { x: 3420, y: 300 },
          marks: [
            {
              kind: "arrow",
              points: [
                { x: 1900, y: 100 },
                { x: 2220, y: 150 },
              ],
              label: "Carrega\n\u202eaqui",
            },
            { kind: "note", points: [{ x: 9000, y: 9000 }], label: "fora de todos" },
          ],
        },
      ],
      monitores,
      paraDip,
    );
    const seta = { kind: "arrow", nome: "Ana", texto: "Carrega aqui" };
    expect(porId.get(1)).toEqual([
      {
        ...seta,
        pontos: [
          { x: 1900, y: 100 },
          { x: 2120, y: 100 },
        ],
      },
    ]);
    expect(porId.get(2)).toEqual([
      {
        ...seta,
        pontos: [
          { x: -20, y: 100 },
          { x: 200, y: 100 },
        ],
      },
      { kind: "cursor", nome: "Ana", pontos: [{ x: 1000, y: 200 }] },
    ]);
  });

  it("só mata o PID se ainda for o Cua Driver, e em Mac e Linux insiste", async () => {
    const mortos: Array<[number, string]> = [];
    const sistema = (platform: NodeJS.Platform, nome: string) => ({
      platform,
      executar: async (comando: string) => (comando === "driver" ? "  pid: 77\n" : nome),
      matar: (pid: number, sinal: string) => void mortos.push([pid, sinal]),
      esperar: async () => {},
    });
    // O número já é de outro programa: o serviço saiu.
    expect(await forcarDriver("driver", [], sistema("win32", '"notepad.exe","77","Console"'))).toBe(
      true,
    );
    expect(await forcarDriver("driver", [], sistema("linux", "firefox\n"))).toBe(true);
    // Sem conseguir ver que programa é, não mata nem diz que parou.
    expect(await forcarDriver("driver", [], sistema("win32", ""))).toBe(false);
    expect(mortos).toEqual([]);
    // Continua lá depois de morto: não parou, e é isso que responde.
    expect(
      await forcarDriver("driver", [], sistema("win32", '"cua-driver.exe","77","Console"')),
    ).toBe(false);
    expect(mortos).toEqual([[77, "SIGTERM"]]);
    mortos.length = 0;
    await forcarDriver("driver", [], sistema("darwin", "/usr/local/bin/cua-driver\n"));
    expect(mortos).toEqual([
      [77, "SIGTERM"],
      [77, "SIGKILL"],
    ]);
  });
});
