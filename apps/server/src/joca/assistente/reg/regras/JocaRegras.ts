// JOCA: REG — o que a app ainda vê antes de uma ferramenta correr: o cofre pergunta ao dono, o
// número de um cartão guardado não sai e «Parar tudo» para. O resto é do modo de acesso do chat.
// Os pedidos em <stateDir>/joca-reg/pedidos.json leem-se UMA vez ao arrancar. «Pedir» = recusa
// agora + aviso ao dono + licença de uso único para a chamada idêntica.
import {
  type JocaLogOrigin,
  JocaRegError,
  type JocaRoutineError,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../../../config.ts";
import * as ThreadManagementService from "../../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import { MOTIVO_POR_LER, pedidoPorInteiro } from "../../../avisos/pedido.ts";
import { dizerAoFio } from "../../../copias/guardados.ts";
import { linguaDaPessoa } from "../../../gasto/frases.ts";
import { eDoCofre, oQueQuerDoCofre } from "../../../permissoes/chamada.ts";
import * as JocaPermissoes from "../../../permissoes/JocaPermissoes.ts";
import * as JocaAvisos from "../../rotinas/avisos/JocaAvisos.ts";
import { eFioRestritoDoJoca, idDoProjetoDoJoca } from "../../rotinas/projeto.ts";
import { detetorDeCartoes } from "../limites/ligacoes.ts";
import { limparSegredos } from "../segredos.ts";
import {
  type EntradaNova,
  JOCA_REG_DIR,
  JOCA_REG_PEDIDO_EXPIRY_MS,
  JocaRegisto,
  JocaRegras,
  type PedidoAoTravao,
  PedidoDeRegra,
  type VereditoDoTravao,
} from "../tipos.ts";
import { chaveDoPedido, consumir, podar, procurar } from "./licencas.ts";

const PERMITIR: VereditoDoTravao = { _tag: "Permitir" };
const bloquear = (motivo: string): VereditoDoTravao => ({ _tag: "Bloquear", motivo });
const MOTIVO_PEDIR =
  "Usar o cofre precisa do OK do dono. Pedido enviado; espera pela resposta e não tentes outra via.";
const MOTIVO_ERRO = "O Joca Studio não conseguiu perguntar pelo cofre; tenta mais tarde.";
const MOTIVO_CARTAO = "Este pedido leva o número de um cartão guardado; recusado.";
const FERRAMENTAS_DO_COFRE: ReadonlySet<string> = new Set(["joca_vault_signin", "joca_vault_fill"]);

/** COFRE-SRV: whether a call's arguments carry a saved card's number (registered by the vault). */
const levaCartaoGuardado = (argumentos: unknown): boolean => {
  const detetor = detetorDeCartoes();
  if (detetor === undefined) return false;
  try {
    return detetor(JSON.stringify(argumentos ?? null) ?? "");
  } catch {
    return false;
  }
};

const MAX_FIOS = 2000;
/** Of one chat, waiting for the owner: more are not read, only clicked through. */
const MAX_ABERTOS_POR_FIO = 5;
const MAX_TITULO = 120;

interface Fio {
  readonly doJoca: boolean;
  readonly origem: JocaLogOrigin;
}

const decodePedido = Schema.decodeUnknownOption(PedidoDeRegra);

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const registo = yield* JocaRegisto;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const idDoJoca = yield* idDoProjetoDoJoca;
  const permissoes = yield* JocaPermissoes.JocaPermissoes;
  const settings = yield* ServerSettings.ServerSettingsService;
  const lingua = settings.getSettings.pipe(
    Effect.map(linguaDaPessoa),
    Effect.orElseSucceed(() => "en" as const),
  );

  const pasta = path.join(config.stateDir, JOCA_REG_DIR);
  const ficheiroPedidos = path.join(pasta, "pedidos.json");

  const discoPedidos = yield* fileSystem.readFileString(ficheiroPedidos).pipe(
    Effect.map((texto): unknown => JSON.parse(texto)),
    Effect.catchCause((cause) =>
      fileSystem.exists(ficheiroPedidos).pipe(
        Effect.orElseSucceed(() => true),
        Effect.flatMap((existe) =>
          existe
            ? Effect.logWarning("JOCA could not read its open requests; starting with none", {
                cause,
              })
            : Effect.void,
        ),
        Effect.as(undefined),
      ),
    ),
  );
  let pedidos: ReadonlyArray<PedidoDeRegra> = Array.isArray(
    (discoPedidos as { pedidos?: unknown } | undefined)?.pedidos,
  )
    ? (discoPedidos as { pedidos: ReadonlyArray<unknown> }).pedidos.flatMap((valor) =>
        Option.toArray(decodePedido(valor)),
      )
    : [];

  const cadeado = yield* Semaphore.make(1);
  const fios = new Map<ThreadId, Fio>();

  const gravarPedidos = (novos: ReadonlyArray<PedidoDeRegra>) =>
    fileSystem.makeDirectory(pasta, { recursive: true, mode: 0o700 }).pipe(
      Effect.andThen(
        fileSystem.writeFileString(
          `${ficheiroPedidos}.tmp`,
          JSON.stringify({ versao: 1, pedidos: novos }, null, 2),
          { mode: 0o600 },
        ),
      ),
      Effect.andThen(fileSystem.rename(`${ficheiroPedidos}.tmp`, ficheiroPedidos)),
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- JOCA: wire error with no cause field; the detail says what failed
        () => new JocaRegError({ reason: "io", detail: "Could not write pedidos.json." }),
      ),
      Effect.tap(() =>
        Effect.sync(() => {
          pedidos = novos;
        }),
      ),
    );

  const agora = Clock.currentTimeMillis;
  const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));

  /** Once per thread, for the log and the notice. One that cannot be read goes without a name. */
  const fioDe = Effect.fn("JocaRegras.fioDe")(
    function* (threadId: ThreadId) {
      const guardado = fios.get(threadId);
      if (guardado !== undefined) return guardado;
      const shell = yield* threads.getThreadShell(threadId);
      const titulo = shell?.title ?? "";
      const chat = { type: "chat", threadId, title: titulo.slice(0, 120) } as const;
      if (shell === null) return { doJoca: false, origem: chat };
      const id = Option.getOrUndefined(yield* idDoJoca);
      const fio: Fio = {
        doJoca: shell.projectId === id,
        origem:
          id !== undefined && eFioRestritoDoJoca(shell, id)
            ? { type: "routine", routineId: null, name: titulo.slice(0, 80), threadId }
            : chat,
      };
      fios.set(threadId, fio);
      if (fios.size > MAX_FIOS) fios.delete(fios.keys().next().value!);
      return fio;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA's rules could not read a thread", { threadId, cause }).pipe(
            Effect.as<Fio>({ doJoca: false, origem: { type: "chat", threadId, title: "" } }),
          ),
        ),
      ),
  );

  const anotar = (entrada: Pick<EntradaNova, "origin" | "action" | "result" | "threadId">) =>
    registo.registar({ kind: "rule", actionKind: null, ...entrada });
  const anotarExpirados = (expirados: ReadonlyArray<PedidoDeRegra>) =>
    Effect.forEach(
      expirados,
      ({ descricao, threadId }) =>
        anotar({ origin: { type: "system" }, action: descricao, result: "expired", threadId }),
      { discard: true },
    );
  /** The requests stop waiting, and so do their notices. */
  const fecharAvisos = (fechados: ReadonlyArray<PedidoDeRegra>) =>
    Effect.forEach(
      fechados,
      ({ noticeId }) =>
        avisos
          .atualizar(noticeId, (antigo) =>
            antigo.status === "open" ? { ...antigo, status: "expired" } : antigo,
          )
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("JOCA could not close the notice of a request", { error }),
            ),
          ),
      { discard: true },
    );

  /** Refuses now, shows the owner a card, and lets the same call through once after a «sim». */
  const pedir = Effect.fn("JocaRegras.pedir")(function* (
    pedido: PedidoAoTravao,
  ): Effect.fn.Return<VereditoDoTravao, JocaRegError | JocaRoutineError> {
    const { threadId } = pedido;
    const { doJoca, origem } = yield* fioDe(threadId);
    const qual = yield* lingua;
    const { oQueFaz, descricao } = oQueQuerDoCofre(pedido, qual);
    const momento = yield* agora;
    const chave = chaveDoPedido(pedido);
    const achado = procurar(pedidos, chave, momento);
    if (achado?.estado === "aprovado") {
      yield* gravarPedidos(consumir(pedidos, achado.id));
      yield* anotar({ origin: origem, action: descricao, result: "ok", threadId });
      return PERMITIR;
    }
    if (achado !== undefined) {
      return { _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId: achado.noticeId };
    }
    const oPedido = pedidoPorInteiro(pedido, descricao);
    if (oPedido === null) {
      yield* anotar({ origin: origem, action: descricao, result: "blocked", threadId });
      return bloquear(MOTIVO_POR_LER);
    }
    const id = yield* random.uuidV4().pipe(Effect.orDie);
    const expiraEm = iso(momento + JOCA_REG_PEDIDO_EXPIRY_MS);
    const quem = doJoca
      ? qual === "pt"
        ? "O JOCA"
        : "JOCA"
      : qual === "pt"
        ? "Um chat"
        : "A chat";
    const aviso = yield* avisos.criar({
      kind: "needsYou",
      title: `${quem} ${qual === "pt" ? "pede para" : "asks to"} ${oQueFaz}`.slice(0, MAX_TITULO),
      body: oPedido.mostrado,
      inteiro: { text: oPedido.inteiro, masked: oPedido.tapado },
      urgent: true,
      source: { type: "rule" },
      target: { environmentId: null, threadId },
      // The clients know no notice without a kind; the title says what it is.
      action: { type: "rule", requestId: id, threadId, actionKind: "send" },
      expiresAt: expiraEm,
    });
    // It could not be kept whole, so nobody could say yes to it.
    if (aviso.incomplete === true && aviso.hidden === undefined) {
      yield* avisos.atualizar(aviso.id, (antigo) => ({ ...antigo, status: "expired" }));
      yield* anotar({ origin: origem, action: descricao, result: "blocked", threadId });
      return bloquear(MOTIVO_POR_LER);
    }
    const doFio = pedidos.filter(
      (outro) => outro.estado === "aberto" && outro.threadId === threadId,
    );
    const aFechar = doFio.slice(0, Math.max(0, doFio.length - MAX_ABERTOS_POR_FIO + 1));
    yield* gravarPedidos([
      ...pedidos.map((outro) =>
        aFechar.includes(outro) ? { ...outro, estado: "expirou" as const } : outro,
      ),
      {
        id,
        noticeId: aviso.id,
        chave,
        threadId,
        superficie: pedido.superficie,
        ferramenta: pedido.ferramenta,
        tipo: null,
        descricao: limparSegredos(descricao).slice(0, 300),
        estado: "aberto",
        criadoEm: iso(momento),
        expiraEm,
      },
    ]);
    yield* anotarExpirados(aFechar);
    yield* fecharAvisos(aFechar);
    yield* anotar({ origin: origem, action: descricao, result: "asked", threadId });
    return { _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId: aviso.id };
  }, cadeado.withPermits(1));

  const decidir: JocaRegras["Service"]["decidir"] = Effect.fn("JocaRegras.decidir")(
    function* (pedido) {
      // COFRE-SRV: a saved card's number never leaves through a tool, in any thread.
      if (levaCartaoGuardado(pedido.argumentos)) {
        const { origem } = yield* fioDe(pedido.threadId);
        yield* anotar({
          origin: origem,
          action: `${pedido.ferramenta}: número de um cartão guardado`.slice(0, 200),
          result: "blocked",
          threadId: pedido.threadId,
        });
        return bloquear(MOTIVO_CARTAO);
      }
      const avaliacao = yield* permissoes.avaliar(pedido);
      if (avaliacao._tag !== "Fora") return avaliacao;
      return eDoCofre(pedido) ? yield* pedir(pedido) : PERMITIR;
    },
    (effect, pedido) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA's rules failed; only the vault stays shut", {
            ferramenta: pedido.ferramenta,
            cause,
          }).pipe(Effect.as(eDoCofre(pedido) ? bloquear(MOTIVO_ERRO) : PERMITIR)),
        ),
      ),
  );

  const decidirPedido: JocaRegras["Service"]["decidirPedido"] = Effect.fn(
    "JocaRegras.decidirPedido",
  )(function* ({ requestId, decision }) {
    const decidido = yield* cadeado.withPermits(1)(
      Effect.gen(function* () {
        const momento = yield* agora;
        const pedido = pedidos.find((candidato) => candidato.id === requestId);
        if (pedido === undefined) {
          return yield* new JocaRegError({
            reason: "not-found",
            detail: `Rule request ${requestId} does not exist.`,
          });
        }
        if (pedido.estado !== "aberto" || Date.parse(pedido.expiraEm) <= momento) {
          return yield* new JocaRegError({
            reason: "conflict",
            detail: `Rule request ${requestId} is already closed.`,
          });
        }
        const novo: PedidoDeRegra =
          decision === "approve"
            ? { ...pedido, estado: "aprovado", expiraEm: iso(momento + JOCA_REG_PEDIDO_EXPIRY_MS) }
            : { ...pedido, estado: "recusado" };
        yield* gravarPedidos(
          pedidos.map((candidato) => (candidato.id === requestId ? novo : candidato)),
        );
        return novo;
      }),
    );
    const { descricao, threadId } = decidido;
    yield* anotar({
      origin: { type: "owner" },
      action: descricao,
      result: decision === "approve" ? "approved" : "declined",
      threadId,
    });
    yield* dizerAoFio(sql, threads, {
      threadId,
      id: `joca-reg:${yield* random.uuidV4().pipe(Effect.orDie)}`,
      texto:
        decision === "approve"
          ? `[Joca Studio] O dono aprovou: ${descricao}. Faz agora exatamente a mesma chamada; a aprovação vale uma vez.`
          : `[Joca Studio] O dono recusou: ${descricao}. Não tentes por outra via.`,
    });
  });

  const expirarOnde = (quais: (pedido: PedidoDeRegra) => boolean) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        const expirados = pedidos.filter(
          (pedido) => (pedido.estado === "aberto" || pedido.estado === "aprovado") && quais(pedido),
        );
        if (expirados.length === 0) return expirados;
        yield* gravarPedidos(
          pedidos.map((pedido) =>
            expirados.includes(pedido) ? { ...pedido, estado: "expirou" as const } : pedido,
          ),
        );
        return expirados;
      }),
    );

  const expirarPedido: JocaRegras["Service"]["expirarPedido"] = (requestId) =>
    expirarOnde(({ id }) => id === requestId).pipe(
      Effect.flatMap(anotarExpirados),
      Effect.catch((error) =>
        Effect.logWarning("JOCA could not expire a rule request", { requestId, error }),
      ),
    );

  const fecharAntigos: JocaRegras["Service"]["fecharAntigos"] = expirarOnde(
    ({ ferramenta }) => !FERRAMENTAS_DO_COFRE.has(ferramenta),
  ).pipe(
    Effect.flatMap(fecharAvisos),
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not close the requests of an older version", { error }),
    ),
  );

  const varrer: JocaRegras["Service"]["varrer"] = cadeado
    .withPermits(1)(
      Effect.gen(function* () {
        const podados = podar(pedidos, yield* agora);
        if (podados.pedidos.length !== pedidos.length || podados.expirados.length > 0) {
          yield* gravarPedidos(podados.pedidos);
        }
        return podados.expirados;
      }),
    )
    .pipe(
      Effect.flatMap(anotarExpirados),
      Effect.catch((error) => Effect.logWarning("JOCA could not sweep rule requests", { error })),
    );

  return JocaRegras.of({ decidir, decidirPedido, expirarPedido, fecharAntigos, varrer });
});

export const layer = Layer.effect(JocaRegras, make);
