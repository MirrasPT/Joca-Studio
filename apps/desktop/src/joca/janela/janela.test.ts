import type { JocaControlOwner, JocaControlSession, JocaOverlayAction } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { it as itEffect } from "@effect/vitest";
import { expect, it } from "vite-plus/test";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { criarControlo, SEM_ORDENS } from "../controlo/controlo.ts";
import { channels } from "./canais.ts";
import janelaHtml from "./janela.html?raw";
import { ouvirJanela, sincronizarJanela, startJanela } from "./janela.ts";
import { criarSessoes } from "./sessoes.ts";

const sessao: JocaControlSession = {
  sessionId: "s1",
  threadId: "t1",
  name: "Ana",
  asked: { mode: "together", clicks: 0 },
  target: { app: "Bloco de notas", windowId: 42 },
};

/** A página verdadeira da janela pequena ligada ao controlo, sem Electron pelo meio. */
function montar() {
  let dono: JocaControlOwner = SEM_ORDENS;
  const mortes: number[] = [];
  let desenhar: (linhas: unknown) => void = () => undefined;
  const sessoes = criarSessoes(({ sessionId, action }) => {
    if (action !== undefined) controlo.carregar(sessionId, action);
  });
  Object.assign(window, {
    jocaJanela: {
      onRows: (ouvinte: typeof desenhar) => void (desenhar = ouvinte),
      act: (sessionId: string, action: string) => {
        const pedido: JocaOverlayAction = { sessionId, action };
        const estado = sessoes.agir(pedido);
        if (estado?.action !== undefined) controlo.carregar(estado.sessionId, estado.action);
      },
    },
  });
  document.body.innerHTML = janelaHtml;
  // Um guião posto por `innerHTML` não corre, e um elemento novo corria noutro `window`.
  new Function(document.querySelector("script")!.textContent)();
  const controlo = criarControlo(
    {
      registarParar: async () => ({ registado: true, rotulo: "Esc" }),
      largarParar: () => undefined,
      ler: () => dono,
      escrever: (_ficheiro, novo) => void (dono = novo),
      pids: () => [],
      matarDriver: async () => {
        mortes.push(dono.stops);
        return true;
      },
      mostrar: (linha) => {
        sessoes.aplicar(linha, "principal");
        desenhar(sessoes.lista());
      },
      riscar: () => undefined,
      lugarDaJanela: () => undefined,
      arrumador: undefined,
      monitores: () => [],
      falar: () => undefined,
      passarCliques: () => undefined,
      donoNaJanela: () => false,
      ultimoToque: () => undefined,
      hora: () => 0,
      repetir: () => () => undefined,
      agora: () => 0,
      portugues: () => true,
    },
    "ordens.json",
  );
  const botao = (texto: string) =>
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === texto)!;
  return { controlo, botao, mortes, ler: () => dono };
}

const pedido = { ownerFile: "ordens.json", sessions: [sessao] };

it("os botões do controlo chegam à ordem gravada, com o agente a mudar a linha a meio", async () => {
  const { controlo, botao, mortes, ler } = montar();
  await controlo.receber(pedido);
  const parar = botao("Parar");
  const junto = botao("Em conjunto");
  // O agente passa a outro programa entre a pessoa ver o botão e carregar: é o mesmo botão.
  await controlo.receber({
    ...pedido,
    sessions: [{ ...sessao, target: { app: "Calculadora", windowId: 43 } }],
  });
  expect(botao("Parar")).toBe(parar);
  expect(botao("Em conjunto")).toBe(junto);
  junto.click();
  expect(ler().modes).toEqual({ t1: "together" });
  botao("Parar").click();
  expect(ler()).toMatchObject({ stopped: true, stops: 1 });
  // A ordem já estava gravada quando o serviço foi morto.
  expect(mortes).toEqual([1]);
  botao("Retomar").click();
  expect(ler().stopped).toBe(false);
});

/** Uma janela do Electron a fingir: nasce escondida e só carrega quando o teste manda. */
class JanelaFalsa {
  static todas: JanelaFalsa[] = [];
  visivel = false;
  destruida = false;
  protegida = false;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  readonly linhas: number[] = [];
  private readonly ouvintes = new Map<string, (...args: unknown[]) => void>();
  private readonly ouvir = (nome: string, fn: (...args: unknown[]) => void) =>
    void this.ouvintes.set(nome, fn);
  readonly on = this.ouvir;
  readonly webContents = {
    on: this.ouvir,
    once: this.ouvir,
    ipc: { on: this.ouvir },
    setWindowOpenHandler: () => undefined,
    send: (_canal: string, linhas: ReadonlyArray<unknown>) => void this.linhas.push(linhas.length),
  };
  readonly opcoes: Electron.BrowserWindowConstructorOptions;
  constructor(opcoes: Electron.BrowserWindowConstructorOptions) {
    this.opcoes = opcoes;
    JanelaFalsa.todas.push(this);
  }
  emitir(nome: string, ...args: unknown[]) {
    this.ouvintes.get(nome)?.(...args);
  }
  loadURL = async () => undefined;
  setAlwaysOnTop() {}
  setIgnoreMouseEvents() {}
  moveTop() {}
  setContentProtection(sim: boolean) {
    this.protegida = sim;
  }
  setBounds(bounds: typeof this.bounds) {
    this.bounds = bounds;
  }
  getBounds = () => this.bounds;
  isVisible = () => this.visivel;
  isDestroyed = () => this.destruida;
  showInactive() {
    this.visivel = true;
  }
  hide() {
    this.visivel = false;
  }
  destroy() {
    this.visivel = false;
    this.destruida = true;
  }
}

let revisao = 0;
const linha = (sessionId: string, aberta = true) =>
  sincronizarJanela({
    sessionId,
    revision: ++revisao,
    owner: "controlo",
    modes: aberta ? ["control"] : [],
    target: null,
    paused: false,
    view: { title: "Ana", buttons: [{ action: "parar", label: "Parar", tone: "danger" }] },
  });
/** Deixa correr o que a janela adiou para a volta seguinte. */
const vez = Effect.yieldNow;

const comJanela = <A>(
  teste: (ecra: Map<string, number>) => Effect.Effect<A>,
  registo: Layer.Layer<never> = Layer.empty,
) => {
  JanelaFalsa.todas = [];
  const ecra = new Map<string, number>();
  const contar = (nome: string, soma: number) => void ecra.set(nome, (ecra.get(nome) ?? 0) + soma);
  const monitor = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const electron = {
    BrowserWindow: JanelaFalsa,
    screen: {
      getPrimaryDisplay: () => monitor,
      getDisplayNearestPoint: () => monitor,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      on: (nome: string) => contar(nome, 1),
      off: (nome: string) => contar(nome, -1),
    },
  } as never;
  const servicos = Effect.gen(function* () {
    const path = yield* Path.Path;
    return Layer.mergeAll(
      DesktopState.layer,
      FileSystem.layerNoop({ writeFileString: () => Effect.void }),
      Layer.succeed(
        DesktopEnvironment.DesktopEnvironment,
        DesktopEnvironment.DesktopEnvironment.of({
          platform: "win32",
          displayName: "Joca Studio",
          stateDir: "/estado",
          dirname: "/app",
          path,
        } as DesktopEnvironment.DesktopEnvironment["Service"]),
      ),
      Layer.succeed(ElectronWindow.ElectronWindow, {
        main: Effect.succeedNone,
      } as unknown as ElectronWindow.ElectronWindow["Service"]),
    );
  }).pipe(Effect.provide(Path.layer), Layer.unwrap);
  return startJanela(electron).pipe(
    Effect.andThen(teste(ecra)),
    Effect.scoped,
    Effect.provide(Layer.provideMerge(servicos, registo)),
    Effect.as(ecra),
  );
};

itEffect.effect(
  "sem linhas a janela é destruída, e a seguinte nasce protegida e no mesmo sítio",
  () =>
    Effect.gen(function* () {
      const ecra = yield* comJanela(() =>
        Effect.gen(function* () {
          linha("a");
          const primeira = JanelaFalsa.todas[0]!;
          primeira.emitir("did-finish-load");
          expect(primeira.visivel).toBe(true);
          // Com o abrandamento desligado, o Electron não volta a pôr a página a receber cliques
          // depois de o ecrã bloquear ou se desligar (electron/electron#56379).
          expect(primeira.opcoes.webPreferences?.backgroundThrottling).not.toBe(false);
          primeira.emitir("will-move", {}, { x: 100, y: 500, width: 360, height: 60 });

          // «Parar» troca a linha do agente pela de «Parado» na mesma volta: a janela fica.
          linha("a", false);
          linha("parado");
          yield* vez;
          expect(JanelaFalsa.todas).toHaveLength(1);
          expect(primeira.visivel).toBe(true);

          linha("parado", false);
          yield* vez;
          expect(primeira.destruida).toBe(true);

          linha("b");
          const segunda = JanelaFalsa.todas[1]!;
          expect(segunda.visivel).toBe(false);
          segunda.emitir("did-finish-load");
          expect(segunda).toMatchObject({ visivel: true, protegida: true });
          expect(segunda.bounds).toEqual({ x: 100, y: 500, width: 360, height: 60 });
        }),
      );
      // Duas janelas, um só ouvinte dos monitores, e nenhum depois de a app fechar.
      expect([...ecra.values()]).toEqual([0, 0]);
      expect(JanelaFalsa.todas.every(({ destruida }) => destruida)).toBe(true);
    }),
);

itEffect.effect(
  "uma linha que acaba e volta com a página a carregar aparece só na janela nova",
  () =>
    comJanela(() =>
      Effect.gen(function* () {
        linha("a");
        linha("a", false);
        yield* vez;
        linha("b");
        linha("c");
        expect(JanelaFalsa.todas).toHaveLength(2);
        const [velha, nova] = JanelaFalsa.todas as [JanelaFalsa, JanelaFalsa];
        velha.emitir("did-finish-load");
        velha.emitir("did-fail-load", {}, -3, "ERR_ABORTED");
        expect(nova).toMatchObject({ visivel: false, linhas: [] });
        nova.emitir("did-finish-load");
        expect(nova).toMatchObject({ visivel: true, linhas: [2] });
        expect(velha.linhas).toEqual([]);
      }),
    ),
);

itEffect.effect("uma janela que rebenta logo ao nascer volta sozinha, uma só vez", () =>
  comJanela(() =>
    Effect.gen(function* () {
      const rebentar = () =>
        JanelaFalsa.todas
          .at(-1)!
          .emitir("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
      linha("a");
      rebentar();
      yield* TestClock.adjust("2 seconds");
      expect(JanelaFalsa.todas).toHaveLength(2);
      JanelaFalsa.todas[1]!.emitir("did-finish-load");
      expect(JanelaFalsa.todas[1]).toMatchObject({ visivel: true, linhas: [1] });
      // Se nem a segunda se aguenta, espera pela linha seguinte em vez de tentar sem fim.
      rebentar();
      yield* TestClock.adjust("1 minute");
      expect(JanelaFalsa.todas).toHaveLength(2);
      linha("a");
      expect(JanelaFalsa.todas).toHaveLength(3);
    }),
  ),
);

itEffect.effect("um botão carregado chega a quem o ouve e fica no registo da app", () =>
  Effect.gen(function* () {
    const eventos: string[] = [];
    const tracer = Tracer.make({
      span: (opcoes) => {
        const span = new Tracer.NativeSpan(opcoes);
        const guardar = span.event.bind(span);
        span.event = (nome, ...resto) => {
          eventos.push(nome);
          guardar(nome, ...resto);
        };
        return span;
      },
    });
    const acoes: Array<string | undefined> = [];
    yield* comJanela(
      () =>
        Effect.gen(function* () {
          const largar = ouvirJanela(({ action }) => void (action && acoes.push(action)));
          linha("a");
          const carregar = (action: string) =>
            JanelaFalsa.todas[0]!.emitir(channels.action, {}, { sessionId: "a", action });
          carregar("parar");
          carregar("outra");
          yield* vez;
          largar();
        }),
      Layer.merge(Layer.succeed(Tracer.Tracer, tracer), Logger.layer([Logger.tracerLogger])),
    );
    expect(acoes).toEqual(["parar"]);
    expect(eventos).toEqual([
      "small window button pressed",
      "a small window button had nobody to answer it",
    ]);
  }),
);
