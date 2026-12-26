import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { JocaCofreDesktopPedido, JocaCofreDesktopResposta } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import { afterEach, vi } from "vite-plus/test";

const touchId = vi.hoisted(() => ({
  canPromptTouchID: vi.fn(() => true),
  promptTouchID: vi.fn(async (_motivo: string) => {}),
}));
vi.mock("electron", () => ({ systemPreferences: touchId }));

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { JOCA_COFRE_PREENCHER_CHANNEL } from "./cofreChannel.ts";
import {
  type Cifra,
  type FrameAlvo,
  gravarCofre,
  lerCofre,
  migrarSePreciso,
  mostrarPassword,
  preencher,
  receberResposta,
} from "./cofre.ts";
import { COFRE_VAZIO, type Cofre } from "./regras.ts";
import { definirEnvio, receberResposta as respostaDoServidor } from "./servidor.ts";

const SEGREDO = "palavra-passe-muito-secreta";

const cifraFalsa = (disponivel = true): Cifra => ({
  indisponivel: async () => (disponivel ? undefined : "sem keychain"),
  cifrar: async (texto) =>
    new TextEncoder().encode(`cofre:${Buffer.from(texto).toString("base64")}`),
  decifrar: async (dados) =>
    Buffer.from(new TextDecoder().decode(dados).replace(/^cofre:/, ""), "base64").toString(),
});

const entrada = (id: string, origin: string, username: string, password = SEGREDO) => ({
  id,
  origin,
  username,
  password,
  createdAt: 1,
  updatedAt: 1,
});

const cofre: Cofre = {
  ...COFRE_VAZIO,
  entradas: [entrada("a", "https://site.test", "maria")],
};

/** O servidor do cofre, falso: responde pelo canal como o `JocaCofre` real (só o necessário). */
const servidorFalso = (inicial: { cofreId: string | null; entradas?: Cofre["entradas"] }) => {
  const estado = {
    cofreId: inicial.cofreId,
    entradas: [...(inicial.entradas ?? cofre.entradas)],
    pedidos: [] as Array<JocaCofreDesktopPedido>,
  };
  const responder = (pedido: JocaCofreDesktopPedido): JocaCofreDesktopResposta => {
    switch (pedido.op) {
      case "estado":
        return { ok: true, valor: { estado: "aberto", cofreId: estado.cofreId } };
      case "importar":
        estado.cofreId ??= "cofre-novo";
        return { ok: true, valor: { imported: pedido.entradas.length, updated: 0, kept: 0 } };
      case "paraPreencher": {
        const candidatas = estado.entradas.filter(
          (candidata) =>
            candidata.origin === pedido.origin &&
            (pedido.username === undefined || candidata.username === pedido.username) &&
            (pedido.id === undefined || candidata.id === pedido.id),
        );
        if (candidatas.length === 0) return { ok: true, valor: { ok: false, reason: "noLogin" } };
        const [escolhida] = candidatas;
        return {
          ok: true,
          valor: {
            ok: true,
            entrada: {
              origin: escolhida!.origin,
              username: escolhida!.username,
              password: escolhida!.password,
            },
          },
        };
      }
      case "mostrar":
        return { ok: true, valor: { password: SEGREDO } };
      default:
        return { ok: false, motivo: "invalida" };
    }
  };
  definirEnvio((requestId, pedido) => {
    estado.pedidos.push(pedido);
    queueMicrotask(() => respostaDoServidor(requestId, responder(pedido)));
  });
  return estado;
};

afterEach(() => {
  definirEnvio(undefined);
  touchId.canPromptTouchID.mockClear();
  touchId.promptTouchID.mockClear();
});

/** Um frame falso; `responde` diz o que a página devolve (ou nada) quando recebe o pedido. */
const frameFalso = (
  origin: string,
  responde: ((pedido: string, frame: FrameAlvo) => void) | null = (pedido, frame) =>
    receberResposta(pedido, frame, true),
  detached = false,
) => {
  const enviados: Array<{ readonly channel: string; readonly payload: Record<string, unknown> }> =
    [];
  const frame: FrameAlvo = {
    origin,
    detached,
    isDestroyed: () => false,
    send: (channel, payload) => {
      enviados.push({ channel, payload: payload as Record<string, unknown> });
      responde?.((payload as { pedido: string }).pedido, frame);
    },
  };
  return { frame, enviados };
};

const comPasta = <A, E>(
  usar: (pasta: string) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    return yield* usar(yield* fileSystem.makeTempDirectoryScoped());
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("cofre antigo no disco (só para a migração)", () => {
  it.effect("sem safeStorage recusa gravar e não cria ficheiro (nunca em claro)", () =>
    comPasta((pasta) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const ficheiro = path.join(pasta, "joca-cofre.bin");
        const erro = yield* gravarCofre(ficheiro, cofre, cifraFalsa(false)).pipe(Effect.flip);
        assert.strictEqual(erro.motivo, "indisponivel");
        assert.isFalse(yield* fileSystem.exists(ficheiro));
      }),
    ),
  );

  it.effect("lê o cofre cifrado e falha sem citar o conteúdo", () =>
    comPasta((pasta) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const ficheiro = path.join(pasta, "joca-cofre.bin");
        yield* gravarCofre(ficheiro, cofre, cifraFalsa());
        const bruto = new TextDecoder().decode(yield* fileSystem.readFile(ficheiro));
        assert.notInclude(bruto, SEGREDO);
        assert.deepStrictEqual(yield* lerCofre(ficheiro, cifraFalsa()), cofre);
        yield* fileSystem.writeFile(
          ficheiro,
          yield* Effect.promise(() => cifraFalsa().cifrar(`{"version":2,"segredo":"${SEGREDO}"}`)),
        );
        const danificado = yield* lerCofre(ficheiro, cifraFalsa()).pipe(Effect.flip);
        assert.strictEqual(danificado.motivo, "corrompido");
        assert.notInclude(danificado.message, SEGREDO);
      }),
    ),
  );
});

describe("migrarSePreciso", () => {
  const comCofreAntigo = <A, E>(
    usar: (caminhos: {
      readonly ficheiro: string;
      readonly marcador: string;
      readonly cifra: Cifra;
    }) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
  ) =>
    comPasta((pasta) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const ficheiro = path.join(pasta, "joca-cofre.bin");
        yield* gravarCofre(
          ficheiro,
          {
            version: 1,
            entradas: [
              entrada("a", "https://a.test", "maria"),
              entrada("b", "https://b.test", "joao"),
              { ...entrada("c", "https://c.test", "ana"), lastUsedAt: 5 },
            ],
            nunca: ["https://nunca.test"],
          },
          cifraFalsa(),
        );
        return yield* usar({
          ficheiro,
          marcador: path.join(pasta, "joca-cofre.migrado.json"),
          cifra: cifraFalsa(),
        });
      }),
    );

  it.effect("manda importar uma vez, grava o marcador e não toca no ficheiro antigo", () =>
    comCofreAntigo((caminhos) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const antes = yield* fileSystem.readFile(caminhos.ficheiro);
        const mtimeAntes = (yield* fileSystem.stat(caminhos.ficheiro)).mtime;
        const servidor = servidorFalso({ cofreId: "cofre-A" });

        assert.strictEqual(yield* migrarSePreciso(caminhos), "migrado");
        const importados = servidor.pedidos.filter((pedido) => pedido.op === "importar");
        assert.strictEqual(importados.length, 1);
        const [importar] = importados;
        assert.isTrue(importar?.op === "importar");
        if (importar?.op === "importar") {
          assert.deepStrictEqual(
            importar.entradas.map(({ origin, username }) => [origin, username]),
            [
              ["https://a.test", "maria"],
              ["https://b.test", "joao"],
              ["https://c.test", "ana"],
            ],
          );
          assert.strictEqual(importar.entradas[2]!.lastUsedAt, 5);
          assert.deepStrictEqual(importar.nunca, ["https://nunca.test"]);
        }
        const marcador = JSON.parse(yield* fileSystem.readFileString(caminhos.marcador));
        assert.strictEqual(marcador.cofreId, "cofre-A");
        assert.strictEqual(marcador.entradas, 3);

        // Segunda vez, mesmo cofre: só pergunta o estado.
        assert.strictEqual(yield* migrarSePreciso(caminhos), "feito");
        assert.strictEqual(servidor.pedidos.filter((pedido) => pedido.op === "importar").length, 1);

        // Outra máquina do cofre (outro cofreId): migra outra vez.
        servidor.cofreId = "cofre-B";
        assert.strictEqual(yield* migrarSePreciso(caminhos), "migrado");
        assert.strictEqual(servidor.pedidos.filter((pedido) => pedido.op === "importar").length, 2);

        // O ficheiro antigo fica byte a byte igual e com o mesmo mtime.
        assert.deepStrictEqual(yield* fileSystem.readFile(caminhos.ficheiro), antes);
        assert.deepStrictEqual((yield* fileSystem.stat(caminhos.ficheiro)).mtime, mtimeAntes);
      }),
    ),
  );

  it.effect("um cofre ainda por criar ganha o cofreId com a importação", () =>
    comCofreAntigo((caminhos) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        servidorFalso({ cofreId: null });
        assert.strictEqual(yield* migrarSePreciso(caminhos), "migrado");
        const marcador = JSON.parse(yield* fileSystem.readFileString(caminhos.marcador));
        assert.strictEqual(marcador.cofreId, "cofre-novo");
      }),
    ),
  );

  it.effect("sem cofre antigo não pergunta nada ao servidor", () =>
    comPasta((pasta) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const servidor = servidorFalso({ cofreId: "cofre-A" });
        assert.strictEqual(
          yield* migrarSePreciso({
            ficheiro: path.join(pasta, "joca-cofre.bin"),
            marcador: path.join(pasta, "joca-cofre.migrado.json"),
            cifra: cifraFalsa(),
          }),
          "sem-antigo",
        );
        assert.deepStrictEqual(servidor.pedidos, []);
      }),
    ),
  );
});

describe("preencher", () => {
  const preencherCom = (frame: FrameAlvo, username?: string) =>
    preencher({ convidado: { mainFrame: frame, isDestroyed: () => false }, escolha: { username } });

  it.effect.each([
    { caso: "outra origem", origin: "https://evil.test", reason: "noLogin" },
    { caso: "http com entrada https", origin: "http://site.test", reason: "noLogin" },
    { caso: "subdomínio", origin: "https://login.site.test", reason: "noLogin" },
    { caso: "página sem origem (about:blank)", origin: "null", reason: "noPage" },
  ] as const)("recusa $caso sem enviar nada à página", ({ origin, reason }) =>
    Effect.gen(function* () {
      servidorFalso({ cofreId: "cofre-A" });
      const { frame, enviados } = frameFalso(origin);
      assert.deepStrictEqual(yield* preencherCom(frame), { ok: false, reason });
      assert.deepStrictEqual(enviados, []);
    }),
  );

  it.effect("sem servidor do cofre responde unavailable sem enviar nada", () =>
    Effect.gen(function* () {
      const { frame, enviados } = frameFalso("https://site.test");
      assert.deepStrictEqual(yield* preencherCom(frame), { ok: false, reason: "unavailable" });
      assert.deepStrictEqual(enviados, []);
    }),
  );

  it.effect("recusa um frame desligado (a página já navegou)", () =>
    Effect.gen(function* () {
      servidorFalso({ cofreId: "cofre-A" });
      const { frame, enviados } = frameFalso("https://site.test", undefined, true);
      assert.deepStrictEqual(yield* preencherCom(frame), { ok: false, reason: "noPage" });
      assert.deepStrictEqual(enviados, []);
    }),
  );

  it.effect("não envia se a página mudou de origem enquanto o servidor respondia", () =>
    Effect.gen(function* () {
      servidorFalso({ cofreId: "cofre-A" });
      const { frame: base, enviados } = frameFalso("https://site.test");
      let leituras = 0;
      const frame: FrameAlvo = {
        ...base,
        // As duas leituras antes do pedido veem a origem certa; depois a página navegou.
        get origin() {
          leituras += 1;
          return leituras <= 2 ? "https://site.test" : "https://evil.test";
        },
        isDestroyed: base.isDestroyed,
        send: base.send,
      };
      assert.deepStrictEqual(yield* preencherCom(frame, "maria"), { ok: false, reason: "noPage" });
      assert.deepStrictEqual(enviados, []);
    }),
  );

  it.effect("só a página da origem recebe o valor; o resultado nunca o leva", () =>
    Effect.gen(function* () {
      const servidor = servidorFalso({ cofreId: "cofre-A" });
      const { frame, enviados } = frameFalso("https://site.test");
      const resultado = yield* preencherCom(frame, "maria");
      assert.deepStrictEqual(resultado, { ok: true, username: "maria" });
      assert.notInclude(JSON.stringify(resultado), SEGREDO);
      assert.deepStrictEqual(servidor.pedidos, [
        { op: "paraPreencher", origin: "https://site.test", username: "maria" },
      ]);
      assert.strictEqual(enviados.length, 1);
      assert.strictEqual(enviados[0]!.channel, JOCA_COFRE_PREENCHER_CHANNEL);
      assert.deepInclude(enviados[0]!.payload, {
        origin: "https://site.test",
        username: "maria",
        password: SEGREDO,
      });
    }),
  );

  it.effect("a página sem campo de palavra-passe responde noField", () =>
    Effect.gen(function* () {
      servidorFalso({ cofreId: "cofre-A" });
      const { frame } = frameFalso("https://site.test", (pedido, alvo) =>
        receberResposta(pedido, alvo, false),
      );
      assert.deepStrictEqual(yield* preencherCom(frame), { ok: false, reason: "noField" });
    }),
  );

  it.effect("ignora a resposta de outro frame e desiste no prazo", () =>
    Effect.gen(function* () {
      servidorFalso({ cofreId: "cofre-A" });
      const outro = frameFalso("https://site.test").frame;
      const enviado = yield* Deferred.make<void>();
      const { frame } = frameFalso("https://site.test", (pedido) => {
        receberResposta(pedido, outro, true);
        Deferred.doneUnsafe(enviado, Effect.void);
      });
      const fibra = yield* preencherCom(frame).pipe(Effect.forkChild);
      // O prazo já corre quando a página recebe o pedido.
      yield* Deferred.await(enviado);
      yield* TestClock.adjust("5 seconds");
      assert.deepStrictEqual(yield* Fiber.join(fibra), { ok: false, reason: "timeout" });
    }),
  );
});

describe("«Mostrar»", () => {
  const mostrar = (platform: NodeJS.Platform) =>
    comPasta((pasta) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        // O handler IPC não tipa o erro (`unknown`); aqui só interessa a mensagem.
        const handler = mostrarPassword.handler({ id: "a" }) as Effect.Effect<
          unknown,
          { readonly message: string },
          DesktopEnvironment.DesktopEnvironment
        >;
        return yield* handler.pipe(
          Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
            platform,
            path,
            stateDir: pasta,
          } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
        );
      }),
    );

  it.effect("no Mac pede o Touch ID antes de a palavra-passe sair do servidor", () =>
    Effect.gen(function* () {
      const servidor = servidorFalso({ cofreId: "cofre-A" });
      touchId.promptTouchID.mockImplementationOnce(async () => {
        assert.deepStrictEqual(servidor.pedidos, []);
      });
      assert.deepStrictEqual(yield* mostrar("darwin"), { password: SEGREDO });
      assert.deepStrictEqual(touchId.promptTouchID.mock.calls, [
        ["mostrar uma palavra-passe guardada"],
      ]);
      assert.deepStrictEqual(servidor.pedidos, [{ op: "mostrar", id: "a" }]);
    }),
  );

  it.effect("Touch ID cancelado: nada é pedido ao servidor", () =>
    Effect.gen(function* () {
      const servidor = servidorFalso({ cofreId: "cofre-A" });
      touchId.promptTouchID.mockRejectedValueOnce(new Error("cancelado"));
      const erro = yield* mostrar("darwin").pipe(
        Effect.match({ onFailure: (error) => error.message, onSuccess: () => "sem erro" }),
      );
      assert.strictEqual(erro, "joca-cofre:cancelado");
      assert.deepStrictEqual(servidor.pedidos, []);
    }),
  );

  it.effect("no Windows não há pedido de biometria (igual a hoje)", () =>
    Effect.gen(function* () {
      servidorFalso({ cofreId: "cofre-A" });
      assert.deepStrictEqual(yield* mostrar("win32"), { password: SEGREDO });
      assert.strictEqual(touchId.promptTouchID.mock.calls.length, 0);
    }),
  );
});
