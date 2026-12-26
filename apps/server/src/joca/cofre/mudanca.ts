// Origem (`mudanca.json`): a-enviar → a-ativar → entregue. Destino (`chegada.json`): a-espera →
// a-ativar → ativa, ou cancelada. A origem só lê enquanto muda. Depois de `a-ativar` quem decide é o
// destino, porque uma resposta perdida não diz o que lá aconteceu. Em ficheiros e não na base de
// dados: repor conversas antigas não pode ressuscitar uma mudança antiga.
import {
  EnvironmentId,
  JocaVaultError,
  JocaVaultMoveId,
  type JocaVaultMoveExpectInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as SecureRandom from "effect/crypto/SecureRandom";
// oxlint-disable effecttsgo/node-builtin-import -- A digest and gzip of the vault in memory.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";

import {
  apagarCofre,
  cofreDoTexto,
  contarPostosDeLado,
  criarChavePropria,
  ficheiroClaro,
  gravarChegada,
  gravarMaquina,
  impressaoDoCofre,
  largarChegada,
  type LeituraDoCofre,
  lerParaConfirmar,
  textoDoCofre,
  tirarCofreIlegivel,
  usarChegada,
} from "./armazem.ts";
import { abrirCom, novaChaveDePares, selarPara } from "./cifra.ts";
import type { AprovadorGuardado, CofreGuardado } from "./tipos.ts";

const CHEGADA_EXPIRA_MS = 24 * 60 * 60 * 1000;
/** For the owner's order, and for a vault that was accepted and has not arrived yet. */
const ORDEM_EXPIRA_MS = 10 * 60 * 1000;
const MAX_COFRE = 64 * 1024 * 1024;
/** `joca_vault_peer` takes 2 000 000 characters. */
const MAX_ENVELOPE = 1_900_000;

const Mudanca = Schema.Struct({
  versao: Schema.Literal(1),
  id: Schema.String,
  para: EnvironmentId,
  cofreId: Schema.String,
  estado: Schema.Literals(["a-enviar", "a-ativar", "entregue"]),
  comecouEm: Schema.String,
  /** The exact file that is handed over: the only one `entregar` may remove. */
  impressao: Schema.optionalKey(Schema.String),
  /** The owner was told how it ended: a file that cannot be removed is read again every minute. */
  avisado: Schema.optionalKey(Schema.Boolean),
});
export type Mudanca = typeof Mudanca.Type;
const Chegada = Schema.Struct({
  versao: Schema.Literal(1),
  id: Schema.String,
  /** The key of the machine it came from: only that one may put it in use or give it up. */
  de: Schema.String,
  estado: Schema.Literals(["a-espera", "a-ativar", "ativa", "cancelada"]),
  em: Schema.Number,
  /** What arrived. It is in use only once a vault read from the disk is this one. */
  cofreId: Schema.String,
  resumo: Schema.String,
});
type Chegada = typeof Chegada.Type;

const ficheiroDaMudanca = ficheiroClaro("mudanca.json", Mudanca);
const ficheiroDaChegada = ficheiroClaro("chegada.json", Chegada);

export const PedidoDeMudanca = Schema.Union([
  Schema.Struct({ op: Schema.Literal("preparar"), id: JocaVaultMoveId, cofreId: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("receber"),
    id: JocaVaultMoveId,
    envelope: Schema.String.check(Schema.isMaxLength(2_000_000)),
  }),
  Schema.Struct({
    op: Schema.Literals(["ativar", "cancelar"]),
    id: JocaVaultMoveId,
    cofreId: Schema.optional(Schema.String),
  }),
  /** The destination asks the vault's home: are you moving this vault to me? */
  Schema.Struct({
    op: Schema.Literal("confirmar"),
    id: JocaVaultMoveId,
    cofreId: Schema.String,
    para: EnvironmentId,
  }),
  /** Any linked machine with that same vault asks: do you have it open too? */
  Schema.Struct({
    op: Schema.Literal("quem-tem"),
    cofreId: Schema.String,
    /** Set by a machine about to use this one's vault. */
    de: Schema.optionalKey(EnvironmentId),
  }),
]);
export type PedidoDeMudanca = typeof PedidoDeMudanca.Type;
const CopiaDoCofre = Schema.Struct({ entradas: Schema.Int, mudadoEm: Schema.String });
export type CopiaDoCofre = typeof CopiaDoCofre.Type;
export const RespostaDeMudanca = Schema.Struct({
  estado: Schema.Literals([
    "pronta",
    "por-autorizar",
    "ocupada",
    "outra-a-espera",
    "por-arrumar",
    "recebida",
    "ativa",
    "cancelada",
    "a-mudar",
  ]),
  chave: Schema.optional(Schema.String),
  resumo: Schema.optional(Schema.String),
  /** `a-mudar`: the key that signs that move. */
  maquina: Schema.optional(Schema.String),
  /** `cancelada`, but this vault came here again later: the newer one is here, or moved on. */
  maisRecente: Schema.optional(Schema.Literals(["aqui", "noutra"])),
  /** `quem-tem`: with `ativa`, what is in the vault here. */
  copia: Schema.optional(CopiaDoCofre),
});
export type RespostaDeMudanca = typeof RespostaDeMudanca.Type;

const erro = (reason: JocaVaultError["reason"], detail: string) =>
  new JocaVaultError({ reason, detail });
const resumoDe = (texto: string) =>
  NodeCrypto.createHash("sha256").update(texto, "utf8").digest("base64url");

type Precisa = FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom;

export type AvisoDeMudanca =
  /** The vault left, and earlier ones kept aside stayed. */
  | { readonly tipo: "postos-de-lado" }
  /** The vault here was not the one that was handed over, so it was kept aside. */
  | { readonly tipo: "outro-cofre" }
  /** Two machines have the same vault. `em`: which has the newer one; null: this one. */
  | {
      readonly tipo: "duas-copias";
      readonly em: { readonly maquina: EnvironmentId; readonly seguiu: boolean } | null;
    };

/** What the vault service lends to a move. Everything runs inside its lock (`comCadeado`). */
export interface CasaDoCofre {
  readonly pasta: string;
  readonly comCadeado: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  readonly host: () => EnvironmentId | null;
  readonly cofre: () => CofreGuardado | null;
  /** The key this machine seals with, or undefined where it has none yet. */
  readonly chave: () => Uint8Array | undefined;
  readonly usarChave: (chave: Uint8Array) => void;
  /** What is in the folder now would be lost if another vault took its place. */
  readonly ocupada: Effect.Effect<boolean, never, Precisa>;
  /** Reads `maquina.json` and the vault again. */
  readonly recarregar: Effect.Effect<void, never, Precisa>;
  /** What the owner must know. Never fails. */
  readonly avisar: (aviso: AvisoDeMudanca) => Effect.Effect<void>;
  /** This computer as an approver the vault takes along, so it can still approve from afar. */
  readonly esteComputador: Effect.Effect<AprovadorGuardado | null>;
  /** This machine, for the vault to know where it lived. */
  readonly estaMaquina: Effect.Effect<{
    readonly maquina: EnvironmentId;
    readonly nome: string;
  } | null>;
}

export const temConteudo = (cofre: CofreGuardado | null): boolean =>
  cofre !== null &&
  (cofre.logins.length > 0 ||
    cofre.cartoes.length > 0 ||
    (cofre.itens ?? []).length > 0 ||
    cofre.recuperacao !== undefined);

/** Asks the vault's home whether it is moving that vault here. Null: it did not answer. */
export type ConfirmarMudanca = (
  casaDoCofre: EnvironmentId,
  id: string,
  cofreId: string,
) => Effect.Effect<RespostaDeMudanca | null>;

interface Rececao {
  readonly id: string;
  readonly cofreId: string;
  readonly de: string;
  readonly privada: string;
  readonly expiraEm: number;
}

/** The machine that receives. `quem` is always the key that signed the request (`pedidos.ts`). */
export const fazerDestino = (
  casa: CasaDoCofre,
  confirmar: ConfirmarMudanca,
  /** Whether a move that left this machine is all settled, finishing it when that takes only this one. */
  arrumada: Effect.Effect<boolean, never, Precisa>,
) => {
  let ordem: (JocaVaultMoveExpectInput & { readonly expiraEm: number }) | null = null;
  let rececao: Rececao | null = null;
  let aMeio = false;

  const CANCELADA: RespostaDeMudanca = { estado: "cancelada" };
  const ATIVA: RespostaDeMudanca = { estado: "ativa" };

  const desistir = Effect.fn("JocaCofre.desistirDaChegada")(function* (chegada: Chegada) {
    yield* ficheiroDaChegada.gravar(casa.pasta, { ...chegada, estado: "cancelada" });
    aMeio = false;
    yield* largarChegada(casa.pasta);
    return CANCELADA;
  });

  const ler = (qual: "chegada" | "cofre") =>
    Effect.suspend(() => {
      const chave = casa.chave();
      return chave === undefined
        ? Effect.fail(erro("noKey", "No key opens the vault that arrived."))
        : lerParaConfirmar(casa.pasta, chave, qual);
    });
  const eADaMudanca = (leitura: LeituraDoCofre, chegada: Chegada) =>
    leitura._tag === "Aberto" &&
    leitura.cofre.cofreId === chegada.cofreId &&
    resumoDe(textoDoCofre(leitura.cofre)) === chegada.resumo;

  /**
   * The other machine removes its vault once it hears `ativa`, so that is only said of the vault of
   * this move, read back from where it is used. Any doubt cancels, and the vault stays there.
   */
  const acabar = Effect.fn("JocaCofre.acabarChegada")(function* (chegada: Chegada) {
    const chegou = yield* ler("chegada");
    if (chegou._tag === "Vazio" ? chegada.estado === "a-espera" : !eADaMudanca(chegou, chegada)) {
      return yield* desistir(chegada);
    }
    aMeio = true;
    if (chegou._tag !== "Vazio") {
      yield* ficheiroDaChegada.gravar(casa.pasta, { ...chegada, estado: "a-ativar" });
      yield* usarChegada(casa.pasta);
    }
    const emUso = yield* ler("cofre");
    if (!eADaMudanca(emUso, chegada)) {
      if (emUso._tag === "Ilegivel") yield* tirarCofreIlegivel(casa.pasta);
      const resposta = yield* desistir(chegada);
      yield* casa.recarregar;
      return resposta;
    }
    yield* gravarMaquina(casa.pasta, null);
    yield* ficheiroDaChegada.gravar(casa.pasta, { ...chegada, estado: "ativa" });
    yield* casa.recarregar;
    aMeio = false;
    return ATIVA;
  });

  /** Asked again after an answer was lost. Here it may have changed since, or moved on. */
  const continuaAtiva = Effect.fn("JocaCofre.chegadaContinuaAtiva")(function* (chegada: Chegada) {
    const leitura = yield* ler("cofre");
    const ca = leitura._tag === "Aberto" && leitura.cofre.cofreId === chegada.cofreId;
    const seguiu = leitura._tag === "Vazio" && casa.host() !== null;
    return ca || seguiu ? ATIVA : yield* desistir(chegada);
  });

  /** The owner's order for one move, from an app connected here. It replaces an earlier one. */
  const esperar = Effect.fn("JocaCofre.esperarMudanca")(function* (
    input: JocaVaultMoveExpectInput,
  ) {
    const expiraEm = (yield* Clock.currentTimeMillis) + ORDEM_EXPIRA_MS;
    ordem = { ...input, expiraEm };
    return expiraEm;
  });

  /**
   * Only the machine that already keeps this one's vault, or the one the owner said to expect, may put
   * a vault here.
   */
  const autorizada = Effect.fn("JocaCofre.mudancaAutorizada")(function* (
    id: string,
    cofreId: string,
    quem: string,
  ) {
    const daOrdem = ordem;
    if (daOrdem?.moveId === id && daOrdem.vaultId === cofreId && daOrdem.fromKey === quem) {
      ordem = null;
      if (daOrdem.expiraEm > (yield* Clock.currentTimeMillis)) return true;
    }
    const daqui = casa.host();
    if (daqui === null) return false;
    // Over this machine's own link, so nobody else can answer. No answer is a no.
    const resposta = yield* confirmar(daqui, id, cofreId);
    return resposta?.estado === "a-mudar" && resposta.maquina === quem;
  });

  /**
   * One arrival at a time: a second would write over the first, whose machine may still ask for it.
   * The same machine with the same vault gave up the first, because it moves one at a time.
   */
  const haOutra = Effect.fn("JocaCofre.haOutraChegada")(function* (cofreId: string, quem: string) {
    const chegada = yield* ficheiroDaChegada.ler(casa.pasta);
    if (chegada?.estado === "a-ativar") return true;
    if (chegada?.estado !== "a-espera") return false;
    const eAMesma = chegada.de === quem && chegada.cofreId === cofreId;
    if (!eAMesma && chegada.em + CHEGADA_EXPIRA_MS > (yield* Clock.currentTimeMillis)) return true;
    yield* desistir(chegada);
    return false;
  });

  /** Tidying up a move that left would remove the vault that arrives. */
  const recusa = Effect.fn("JocaCofre.recusaDaChegada")(function* (cofreId: string, quem: string) {
    if (!(yield* arrumada)) return { estado: "por-arrumar" } satisfies RespostaDeMudanca;
    if (yield* casa.ocupada) return { estado: "ocupada" } satisfies RespostaDeMudanca;
    if (yield* haOutra(cofreId, quem)) {
      return { estado: "outra-a-espera" } satisfies RespostaDeMudanca;
    }
    return null;
  });

  /** That move is not the last one here. The machine that asks opens its old copy again. */
  const jaNaoEEssa = Effect.fn("JocaCofre.jaNaoEEssaChegada")(function* (
    chegada: Chegada | null,
    id: string,
    cofreId: string | undefined,
  ) {
    const voltou = chegada?.estado === "ativa" && chegada.id !== id && chegada.cofreId === cofreId;
    if (!voltou) return CANCELADA;
    if (casa.cofre()?.cofreId === cofreId) {
      yield* casa.avisar({ tipo: "duas-copias", em: null });
      return { ...CANCELADA, maisRecente: "aqui" } satisfies RespostaDeMudanca;
    }
    return casa.host() === null
      ? CANCELADA
      : ({ ...CANCELADA, maisRecente: "noutra" } satisfies RespostaDeMudanca);
  });

  const preparar = Effect.fn("JocaCofre.prepararChegada")(function* (
    id: string,
    cofreId: string,
    quem: string,
  ) {
    if (!(yield* autorizada(id, cofreId, quem))) {
      return { estado: "por-autorizar" } satisfies RespostaDeMudanca;
    }
    const recusada = yield* recusa(cofreId, quem);
    if (recusada !== null) return recusada;
    const { privadaPkcs8, publicaSpki } = novaChaveDePares();
    const expiraEm = (yield* Clock.currentTimeMillis) + ORDEM_EXPIRA_MS;
    rececao = { id, cofreId, de: quem, privada: privadaPkcs8, expiraEm };
    return { estado: "pronta", chave: publicaSpki } satisfies RespostaDeMudanca;
  });

  const receber = Effect.fn("JocaCofre.receberChegada")(function* (
    id: string,
    envelope: string,
    quem: string,
  ) {
    const aceite = rececao;
    const em = yield* Clock.currentTimeMillis;
    if (aceite?.id !== id || aceite.de !== quem || aceite.expiraEm <= em) {
      return yield* erro("expired", "This machine is not waiting for that vault.");
    }
    rececao = null;
    const recusada = yield* recusa(aceite.cofreId, quem);
    if (recusada !== null) return recusada;
    const cofre = yield* Effect.try({
      try: () =>
        cofreDoTexto(
          NodeZlib.gunzipSync(Buffer.from(abrirCom(aceite.privada, envelope), "base64"), {
            maxOutputLength: MAX_COFRE,
          }).toString("utf8"),
        ),
      catch: () => erro("invalid", "The vault that arrived does not open."),
    });
    if (cofre.cofreId !== aceite.cofreId) {
      return yield* erro("invalid", "This is not the vault that was agreed.");
    }
    let chave = casa.chave();
    if (chave === undefined) {
      chave = yield* criarChavePropria(casa.pasta);
      casa.usarChave(chave);
    }
    yield* gravarChegada(casa.pasta, chave, cofre);
    const resumo = resumoDe(textoDoCofre(cofre));
    yield* ficheiroDaChegada.gravar(casa.pasta, {
      versao: 1,
      id,
      de: quem,
      estado: "a-espera",
      em,
      cofreId: cofre.cofreId,
      resumo,
    });
    return { estado: "recebida", resumo } satisfies RespostaDeMudanca;
  });

  /** Runs once: the second call answers what the first did, while it is still true. */
  const ativar = Effect.fn("JocaCofre.ativarChegada")(function* (
    id: string,
    cofreId: string | undefined,
    quem: string,
  ) {
    const chegada = yield* ficheiroDaChegada.ler(casa.pasta);
    if (chegada?.id !== id || chegada.de !== quem || chegada.estado === "cancelada") {
      return yield* jaNaoEEssa(chegada, id, cofreId);
    }
    // Something may have been saved here since it arrived: that stays, and so does the origin's.
    if (chegada.estado === "a-espera" && (!(yield* arrumada) || (yield* casa.ocupada))) {
      return yield* desistir(chegada);
    }
    return yield* chegada.estado === "ativa" ? continuaAtiva(chegada) : acabar(chegada);
  });

  /** After this answers `cancelada`, `ativar` for the same id can never succeed. */
  const cancelar = Effect.fn("JocaCofre.cancelarChegada")(function* (
    id: string,
    cofreId: string | undefined,
    quem: string,
  ) {
    if (rececao?.id === id && rececao.de === quem) rececao = null;
    const chegada = yield* ficheiroDaChegada.ler(casa.pasta);
    if (chegada?.id !== id || chegada.de !== quem || chegada.estado === "cancelada") {
      return yield* jaNaoEEssa(chegada, id, cofreId);
    }
    if (chegada.estado === "a-espera") return yield* desistir(chegada);
    return yield* chegada.estado === "ativa" ? continuaAtiva(chegada) : acabar(chegada);
  });

  const responder = (
    pedido: Exclude<PedidoDeMudanca, { readonly op: "confirmar" | "quem-tem" }>,
    quem: string,
  ) =>
    casa.comCadeado(
      Effect.suspend((): Effect.Effect<RespostaDeMudanca, JocaVaultError, Precisa> => {
        switch (pedido.op) {
          case "preparar":
            return preparar(pedido.id, pedido.cofreId, quem);
          case "receber":
            return receber(pedido.id, pedido.envelope, quem);
          case "ativar":
            return ativar(pedido.id, pedido.cofreId, quem);
          case "cancelar":
            return cancelar(pedido.id, pedido.cofreId, quem);
        }
      }),
    );

  /** At start: finishes what a restart cut. Later: forgets a vault nobody activated. */
  const varrer = casa.comCadeado(
    Effect.gen(function* () {
      const chegada = yield* ficheiroDaChegada.ler(casa.pasta);
      if (chegada?.estado === "a-ativar") return void (yield* acabar(chegada));
      const agora = yield* Clock.currentTimeMillis;
      if (chegada?.estado === "a-espera" && chegada.em + CHEGADA_EXPIRA_MS <= agora) {
        yield* desistir(chegada);
      }
    }),
  );

  /** The last vault that moved here and is in use, for the notice about its backups. */
  const chegou = ficheiroDaChegada
    .ler(casa.pasta)
    .pipe(Effect.map((chegada) => (chegada?.estado === "ativa" ? chegada.id : null)));

  /** True between putting an arrival in use and knowing it: what this machine has in memory is older. */
  return { responder, varrer, esperar, chegou, aMeio: () => aMeio };
};

/** Null: the other machine did not answer, so what it did is unknown. */
export type EnviarMudanca = (
  para: EnvironmentId,
  pedido: PedidoDeMudanca,
) => Effect.Effect<RespostaDeMudanca | null>;

/** The machine the vault leaves. */
export const fazerOrigem = (casa: CasaDoCofre, enviar: EnviarMudanca) => {
  let atual: Mudanca | null = null;

  const guardar = (mudanca: Mudanca) =>
    ficheiroDaMudanca
      .gravar(casa.pasta, mudanca)
      .pipe(Effect.andThen(Effect.sync(() => void (atual = mudanca))));
  const esquecer = ficheiroDaMudanca
    .apagar(casa.pasta)
    .pipe(Effect.andThen(Effect.sync(() => void (atual = null))));

  /** The other machine is the vault's home: points there and removes what was here. */
  const entregar = Effect.fn("JocaCofre.entregarMudanca")(function* (mudanca: Mudanca) {
    // In memory first: from here on it moved, even if this machine cannot write that down yet.
    atual = { ...mudanca, estado: "entregue" };
    yield* guardar(atual);
    yield* gravarMaquina(casa.pasta, mudanca.para);
    const apagado = yield* apagarCofre(casa.pasta, mudanca.impressao);
    // One that cannot be read counts as one with something in it: it never holds up the rest.
    const ficaram = yield* contarPostosDeLado(casa.pasta, casa.chave(), temConteudo).pipe(
      Effect.orElseSucceed(() => 1),
    );
    if (mudanca.avisado !== true && (apagado === "outro" || ficaram > 0)) {
      yield* casa.avisar({ tipo: apagado === "outro" ? "outro-cofre" : "postos-de-lado" });
      yield* guardar({ ...mudanca, estado: "entregue", avisado: true });
    }
    yield* esquecer;
    yield* casa.recarregar;
  });

  const seguir = Effect.fn("JocaCofre.seguirMudanca")(function* (
    mudanca: Mudanca,
    resposta: RespostaDeMudanca | null,
  ) {
    if (resposta?.estado === "ativa") {
      // The vault is in use there, so it did not fail: `continuar` finishes the tidying here.
      yield* entregar(mudanca).pipe(
        Effect.catch((error) =>
          Effect.logWarning("JOCA moved the vault but could not tidy up here yet", {
            detail: error.detail,
          }),
        ),
      );
      return "mudou" as const;
    }
    if (resposta?.estado === "cancelada") {
      yield* esquecer;
      if (resposta.maisRecente !== undefined) {
        const em = { maquina: mudanca.para, seguiu: resposta.maisRecente === "noutra" };
        yield* casa.avisar({ tipo: "duas-copias", em });
      }
      return "ficou" as const;
    }
    return "por-confirmar" as const;
  });

  const mudar = (input: {
    readonly para: EnvironmentId;
    readonly cofreId: string;
    readonly id: string;
  }) =>
    casa.comCadeado(
      Effect.gen(function* () {
        const cofre = casa.cofre();
        if (atual !== null) return yield* erro("conflict", "The vault is already moving.");
        if (cofre === null) return yield* erro("remote", "The vault is not on this machine.");
        if (cofre.cofreId !== input.cofreId) {
          return yield* erro("conflict", "This is not the vault you confirmed.");
        }
        const computador = yield* casa.esteComputador;
        const esta = yield* casa.estaMaquina;
        const comecouEm = DateTime.formatIso(yield* DateTime.now);
        const levar: CofreGuardado = {
          ...cofre,
          aprovadores: [
            ...cofre.aprovadores.filter((aprovador) => aprovador.id !== computador?.id),
            ...(computador === null ? [] : [computador]),
          ],
          ...(esta === null
            ? {}
            : {
                moradas: [
                  ...(cofre.moradas ?? []).filter(({ maquina }) => maquina !== esta.maquina),
                  { ...esta, ate: comecouEm },
                ],
              }),
        };
        const impressao = yield* impressaoDoCofre(casa.pasta);
        if (impressao === null) return yield* erro("remote", "The vault is not on this machine.");
        const texto = textoDoCofre(levar);
        const pacote = NodeZlib.gzipSync(Buffer.from(texto, "utf8")).toString("base64");
        if (pacote.length * 1.34 + 200 > MAX_ENVELOPE) {
          return yield* erro("invalid", "The vault is too large to move over the link.");
        }
        const mudanca: Mudanca = {
          versao: 1,
          id: input.id,
          para: input.para,
          cofreId: input.cofreId,
          estado: "a-enviar",
          comecouEm,
          impressao,
        };
        yield* guardar(mudanca);
        const desistir = (reason: JocaVaultError["reason"], detail: string) =>
          enviar(input.para, { op: "cancelar", id: input.id }).pipe(
            Effect.andThen(esquecer),
            Effect.andThen(Effect.fail(erro(reason, detail))),
          );
        const pronta = yield* enviar(input.para, {
          op: "preparar",
          id: input.id,
          cofreId: input.cofreId,
        });
        if (pronta?.estado === "por-autorizar") {
          return yield* desistir(
            "unavailable",
            "That machine was not told to expect this vault. Nothing changed.",
          );
        }
        if (pronta?.estado === "ocupada") {
          return yield* desistir("conflict", "That machine already has a vault of its own.");
        }
        if (pronta?.estado === "por-arrumar") {
          return yield* desistir(
            "conflict",
            "That machine is still finishing a move of its own. Open Joca Studio on both machines, wait a minute and try again. Nothing changed.",
          );
        }
        if (pronta?.estado === "outra-a-espera") {
          return yield* desistir(
            "conflict",
            "Another vault is still on its way to that machine. Finish or cancel that move first.",
          );
        }
        const chave = pronta?.chave;
        if (chave === undefined) {
          return yield* desistir("unavailable", "That machine did not answer. Nothing changed.");
        }
        const envelope = yield* Effect.try({
          try: () => selarPara(chave, pacote),
          catch: () => erro("invalid", "That machine's key is not valid."),
        }).pipe(Effect.catch((error) => desistir(error.reason, error.detail)));
        const recebida = yield* enviar(input.para, { op: "receber", id: input.id, envelope });
        if (recebida?.estado !== "recebida" || recebida.resumo !== resumoDe(texto)) {
          return yield* desistir(
            "unavailable",
            "The vault did not arrive whole. It stays here and nothing changed.",
          );
        }
        const chegou: Mudanca = { ...mudanca, estado: "a-ativar" };
        yield* guardar(chegou).pipe(Effect.catch((error) => desistir(error.reason, error.detail)));
        const fim = yield* seguir(
          chegou,
          yield* enviar(input.para, { op: "ativar", id: input.id, cofreId: input.cofreId }),
        );
        if (fim === "ficou") {
          return yield* erro("unavailable", "That machine gave up. The vault stays here.");
        }
        return fim;
      }),
    );

  /** Asks again after an answer was lost. */
  const continuar = casa.comCadeado(
    Effect.suspend(() => {
      const mudanca = atual;
      if (mudanca?.estado === "entregue") return entregar(mudanca);
      return mudanca?.estado === "a-ativar"
        ? enviar(mudanca.para, {
            op: "ativar",
            id: mudanca.id,
            cofreId: mudanca.cofreId,
          }).pipe(
            Effect.flatMap((resposta) => seguir(mudanca, resposta)),
            Effect.asVoid,
          )
        : Effect.void;
    }),
  );

  const cancelar = (id: string, forcar: boolean) =>
    casa.comCadeado(
      Effect.gen(function* () {
        const mudanca = atual;
        if (mudanca?.id !== id) return yield* erro("not-found", "That move already ended.");
        if (mudanca.estado === "entregue") {
          yield* entregar(mudanca);
          return "mudou" as const;
        }
        const fim = yield* seguir(
          mudanca,
          yield* enviar(mudanca.para, {
            op: "cancelar",
            id: mudanca.id,
            cofreId: mudanca.cofreId,
          }),
        );
        if (fim !== "por-confirmar") return fim;
        if (!forcar) {
          return yield* erro(
            "unavailable",
            "The other machine did not answer, so it is not known which one has the vault.",
          );
        }
        yield* esquecer;
        return "ficou" as const;
      }),
    );

  /** Inside the lock. Only a move the other machine confirmed can end without asking it again. */
  const arrumada = Effect.suspend(() => {
    const mudanca = atual;
    if (mudanca === null) return Effect.succeed(true);
    if (mudanca.estado !== "entregue") return Effect.succeed(false);
    return entregar(mudanca).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  });

  /** Once, before the vault is used. */
  const arrancar = Effect.gen(function* () {
    const mudanca = yield* ficheiroDaMudanca.ler(casa.pasta);
    if (mudanca === null) return;
    atual = mudanca;
    // Never activated there, and only this machine could have asked for it.
    if (mudanca.estado === "a-enviar") yield* esquecer;
    if (mudanca.estado === "entregue") yield* entregar(mudanca);
  });

  /** Outside the lock: `mudar` holds it while the other machine asks this. */
  const confirmar = (
    pedido: Extract<PedidoDeMudanca, { readonly op: "confirmar" }>,
    maquina: string,
  ): RespostaDeMudanca =>
    atual?.estado === "a-enviar" &&
    atual.id === pedido.id &&
    atual.cofreId === pedido.cofreId &&
    atual.para === pedido.para
      ? { estado: "a-mudar", maquina }
      : { estado: "cancelada" };

  return { mudar, continuar, cancelar, arrancar, arrumada, confirmar, atual: () => atual };
};
