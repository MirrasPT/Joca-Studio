// JOCA: ROT — os avisos do JOCA («feito» e «precisa de ti») em <casa>/avisos/avisos.json. Um
// ficheiro e um cadeado por processo; as mudanças chegam ao RPC por ouvintes do módulo. O push
// sai em segundo plano e nunca atrasa quem cria o aviso.
import { ePagamento, pedidoDoAviso } from "@t3tools/shared/jocaAvisos";
import {
  type JocaNotice,
  type JocaNoticesSnapshot,
  JocaNotice as JocaNoticeSchema,
  type JocaPushRegisterInput,
  type JocaPushRegisterResult,
  jocaPersonSettings,
  JocaRoutineError,
} from "@t3tools/contracts";
import { avisoCalado, type PreferenciasDeAviso } from "@t3tools/shared/jocaSilencio";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../../config.ts";
import * as ServerEnvironment from "../../../../environment/ServerEnvironment.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import { gravarJson, lerJson, pastaDoJoca } from "../ficheiros.ts";
import { donoDoFio } from "../../../avisos/dono.ts";
import { abrirInteiros } from "../../../avisos/inteiros.ts";
import { MAX_CORPO, textoDoAviso } from "../../../avisos/pedido.ts";
import { estadoDaMaquina, presenca } from "../../../avisos/presenca.ts";
import { emEsperaDaReposicao } from "../../../copias/espera.ts";
import { limparSegredos } from "../../reg/segredos.ts";
import type { AvisoNovo } from "../tipos.ts";
import { contarAbertos, juntar, mesmoAssunto, podar } from "./armazem.ts";
import {
  contarAparelhos,
  enviarPush,
  mensagemDeFecho,
  mensagemDoPush,
  podeEnviarPush,
  registarAparelho,
  tirarAparelho,
} from "./push.ts";

const Ficheiro = Schema.Struct({
  versao: Schema.Literal(1),
  avisos: Schema.Array(JocaNoticeSchema),
  /** The chats' requests that had a notice: a restart never calls for them again. */
  pedidos: Schema.optional(Schema.Array(Schema.String)),
});
const PEDIDOS_LEMBRADOS = 2000;
const NO_INSTANTANEO = 100;
const MAX_TITULO = 120;
// O FCM aceita 4 KB por mensagem.
const FECHOS_POR_PUSH = 40;
const SEM_PREFERENCIAS: PreferenciasDeAviso = {
  jocaQuietHours: null,
  jocaQuietTimeZone: null,
  jocaQuietExceptions: [],
  jocaMutedProjects: [],
  jocaMutedAssistants: [],
};

// One per process: several layer graphs may each build this service, and all write one file.
const cadeado = Semaphore.makeUnsafe(1);
/** What is open and what was asked for, kept by whoever writes, so no chat event reads the file. */
interface Indice {
  readonly abertos: ReadonlyArray<JocaNotice>;
  readonly pedidos: ReadonlyArray<string>;
}
const indices = new Map<string, Indice>();
/** As after a restart, for a test over the same files. */
export const esquecerIndice = () => indices.clear();
const indexar = (ficheiro: string, conteudo: typeof Ficheiro.Type): Indice => {
  const indice = {
    abertos: conteudo.avisos.filter((aviso) => aviso.status === "open"),
    pedidos: conteudo.pedidos ?? [],
  };
  indices.set(ficheiro, indice);
  return indice;
};
const ouvintes = new Set<() => void>();
const avisarOuvintes = () => {
  for (const ouvinte of ouvintes) ouvinte();
};

export const fusoDoServidor = () => DateTime.zoneToString(DateTime.zoneMakeLocal());

export class JocaAvisos extends Context.Service<
  JocaAvisos,
  {
    readonly criar: (novo: AvisoNovo) => Effect.Effect<JocaNotice, JocaRoutineError>;
    readonly ler: Effect.Effect<JocaNoticesSnapshot>;
    /** The current snapshot first, then one after each change. */
    readonly mudancas: Stream.Stream<JocaNoticesSnapshot>;
    readonly obter: (id: string) => Effect.Effect<JocaNotice, JocaRoutineError>;
    readonly todos: Effect.Effect<ReadonlyArray<JocaNotice>>;
    /** The open notices, from memory: asked on every event of every chat. */
    readonly abertos: Effect.Effect<ReadonlyArray<JocaNotice>>;
    /** Whether a chat's request already had its notice, before a restart too. */
    readonly jaPedido: (chave: string) => Effect.Effect<boolean>;
    readonly atualizar: (
      id: string,
      mudar: (aviso: JocaNotice) => JocaNotice,
    ) => Effect.Effect<JocaNotice, JocaRoutineError>;
    readonly marcarVistos: (
      ids: ReadonlyArray<string>,
    ) => Effect.Effect<JocaNoticesSnapshot, JocaRoutineError>;
    readonly abertosComPedido: () => Effect.Effect<ReadonlyArray<JocaNotice>>;
    /** Calls once what the quiet hours kept and still waits for an answer. */
    readonly chamarAdiados: () => Effect.Effect<void, JocaRoutineError>;
    readonly registarAparelho: (
      input: JocaPushRegisterInput,
    ) => Effect.Effect<JocaPushRegisterResult, JocaRoutineError>;
    readonly tirarAparelho: (token: string) => Effect.Effect<void, JocaRoutineError>;
    readonly contarAparelhos: Effect.Effect<number>;
  }
>()("t3/joca/assistente/rotinas/avisos/JocaAvisos") {}

type Precisa =
  | FileSystem.FileSystem
  | Path.Path
  | ServerConfig.ServerConfig
  | ServerSecretStore.ServerSecretStore
  | HttpClient.HttpClient;

const naoEncontrado = (id: string) =>
  new JocaRoutineError({ reason: "not-found", detail: `Notice ${id} does not exist.` });

const make = Effect.gen(function* () {
  const contexto = yield* Effect.context<Precisa>();
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const ambiente = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const emEspera = emEsperaDaReposicao(yield* Effect.serviceOption(SqlClient.SqlClient));
  const escopo = yield* Effect.scope;
  const inteiros = yield* abrirInteiros;
  const comContexto = <A, E>(effect: Effect.Effect<A, E, Precisa>) =>
    Effect.provideContext(effect, contexto);

  const caminho = comContexto(pastaDoJoca("avisos", "avisos.json"));
  const lerFicheiro = caminho.pipe(
    Effect.flatMap((ficheiro) => comContexto(lerJson(ficheiro, Ficheiro))),
    Effect.map(Option.getOrElse((): typeof Ficheiro.Type => ({ versao: 1, avisos: [] }))),
  );
  const lerLista = Effect.map(lerFicheiro, (ficheiro) => ficheiro.avisos);
  // A writer may index while this reads: what it left wins.
  const indice = Effect.gen(function* () {
    const ficheiro = yield* caminho;
    const feito = indices.get(ficheiro);
    if (feito !== undefined) return feito;
    const lido = yield* lerFicheiro;
    return indices.get(ficheiro) ?? indexar(ficheiro, lido);
  });
  const gravarLista = Effect.fnUntraced(function* (
    avisos: ReadonlyArray<JocaNotice>,
    pedido?: string,
  ) {
    const ficheiro = yield* caminho;
    // Nobody answers it any more: what its card hid is forgotten.
    const fechados: Array<string> = [];
    const lista = avisos.map((aviso) => {
      if (aviso.status === "open" || aviso.hidden === undefined) return aviso;
      if (aviso.action !== undefined && "requestId" in aviso.action) {
        fechados.push(aviso.action.requestId);
      }
      const { hidden: _, ...fechado } = aviso;
      return fechado;
    });
    const atuais = (yield* indice).pedidos;
    const pedidos =
      pedido === undefined || atuais.includes(pedido)
        ? atuais
        : [...atuais, pedido].slice(-PEDIDOS_LEMBRADOS);
    const conteudo = {
      versao: 1 as const,
      avisos: lista,
      ...(pedidos.length > 0 ? { pedidos } : {}),
    };
    yield* comContexto(gravarJson(ficheiro, Ficheiro, conteudo));
    indexar(ficheiro, conteudo);
    if (fechados.length > 0) yield* inteiros.esquecer(fechados);
    avisarOuvintes();
  });

  const espera = (aviso: JocaNotice) => aviso.status === "open" && aviso.action !== undefined;
  const instantaneo = (lista: ReadonlyArray<JocaNotice>): JocaNoticesSnapshot => ({
    // What waits for an answer is never pushed out by newer news: its card would vanish.
    notices:
      lista.length <= NO_INSTANTANEO
        ? lista
        : lista
            .toSorted((a, b) => Number(espera(b)) - Number(espera(a)))
            .slice(0, NO_INSTANTANEO)
            .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
    openCount: contarAbertos(lista),
  });
  const ler = Effect.map(lerLista, instantaneo);

  // A restored copy brings the old computer's open notices, for work that cannot run until the person
  // resumes. Kept quiet in the file, so what waits for them calls once then, through a restart too.
  const reterDaCopia = Effect.gen(function* () {
    if (!(yield* emEspera)) return false;
    const lista = yield* lerLista;
    const nova = lista.map((aviso) =>
      aviso.fromCopy && !aviso.quiet && aviso.status === "open" ? { ...aviso, quiet: true } : aviso,
    );
    if (nova.some((aviso, i) => aviso !== lista[i])) yield* gravarLista(nova);
    return true;
  });
  // Before anyone reads the list.
  yield* cadeado
    .withPermits(1)(reterDaCopia)
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not hold the restored notices", { cause }),
      ),
    );

  const empurrar = Effect.fn("JocaAvisos.empurrar")(
    function* (mensagem: (token: string, ambiente: string) => ReturnType<typeof mensagemDeFecho>) {
      const id = Option.isSome(ambiente) ? yield* ambiente.value.getEnvironmentId : "";
      yield* comContexto(enviarPush((token) => mensagem(token, id)));
    },
    Effect.forkIn(escopo),
    Effect.asVoid,
  );

  // Um aviso silencioso ou só do computador nunca chegou ao telemóvel: não há nada a tirar de lá.
  const tirarDosOutros = Effect.fn("JocaAvisos.tirarDosOutros")(function* (
    fechados: ReadonlyArray<JocaNotice>,
  ) {
    const chamaram = fechados.filter((aviso) => !aviso.quiet && aviso.onlyOn !== "computer");
    for (let i = 0; i < chamaram.length; i += FECHOS_POR_PUSH) {
      const parte = chamaram.slice(i, i + FECHOS_POR_PUSH);
      yield* empurrar((token, id) => mensagemDeFecho(parte, token, id));
    }
  });

  const lerPreferencias = settingsService.getSettings.pipe(
    Effect.map(({ jocaPerson }): PreferenciasDeAviso => jocaPersonSettings(jocaPerson)),
    Effect.orElseSucceed(() => SEM_PREFERENCIAS),
  );
  const calado = (
    aviso: Pick<JocaNotice, "kind" | "source" | "action" | "projectId" | "assistantId">,
    preferencias: PreferenciasDeAviso,
    agora: DateTime.Utc,
  ) =>
    avisoCalado(
      {
        kind: aviso.kind,
        source: aviso.source.type,
        payment: ePagamento(aviso.action),
        projectId: aviso.projectId,
        assistantId: aviso.assistantId,
      },
      preferencias,
      DateTime.toDateUtc(agora),
      fusoDoServidor(),
    );

  // A finished work calls where the person is, when it can get there; anything else calls everywhere.
  const aparelhoDoAcabado = Effect.fnUntraced(function* (agora: DateTime.Utc) {
    const { ultimo, telemovelAberto } = presenca(
      DateTime.toEpochMillis(agora),
      yield* estadoDaMaquina,
    );
    if (ultimo !== "phone") return ultimo;
    return telemovelAberto || (yield* comContexto(podeEnviarPush)) ? ultimo : undefined;
  });

  const criar: JocaAvisos["Service"]["criar"] = Effect.fn("JocaAvisos.criar")(function* (novo) {
    const agora = yield* DateTime.now;
    const preferencias = yield* lerPreferencias;
    const { ignorarSilencio, soNoSino, chave, inteiro, ...recebido } = novo;
    let resto = recebido;
    // A chat on this machine says whose it is, when whoever creates the notice does not.
    const dono =
      novo.target?.environmentId === null &&
      (novo.projectId === undefined || novo.assistantId === undefined)
        ? yield* donoDoFio(novo.target.threadId)
        : {};
    const projectId = novo.projectId ?? dono.projectId;
    const assistantId = novo.assistantId ?? dono.assistantId;
    const quiet =
      soNoSino === true ||
      calado(
        { ...resto, projectId, assistantId },
        ignorarSilencio === true ? { ...preferencias, jocaQuietHours: null } : preferencias,
        agora,
      );
    const onlyOn = resto.kind === "done" ? yield* aparelhoDoAcabado(agora) : undefined;
    // A notice is read on a locked screen. Scrubbed before cutting, which could split a secret.
    const corpo = limparSegredos(resto.body);
    const { action } = resto;
    let { hidden } = resto;
    // A permission keeps its own request, which several calls share. One that nobody has whole
    // (`incomplete` already) stays that way: it is answered in its chat.
    if ((action?.type === "rule" || action?.type === "approval") && resto.incomplete !== true) {
      hidden =
        inteiro?.masked === true || corpo !== resto.body
          ? "masked"
          : corpo.length > MAX_CORPO
            ? "cut"
            : undefined;
      const guardado =
        hidden !== undefined &&
        (yield* inteiros.guardar(action.requestId, {
          text: inteiro?.text ?? resto.body,
          hidden,
          expiresAt: resto.expiresAt,
        }));
      // Not kept: nobody can read it, so it is not offered.
      if (hidden !== undefined && !guardado) resto = { ...resto, incomplete: true };
      if (!guardado) hidden = undefined;
    }
    const aviso: JocaNotice = {
      ...resto,
      ...(projectId === undefined ? {} : { projectId }),
      ...(assistantId === undefined ? {} : { assistantId }),
      title: limparSegredos(resto.title).slice(0, MAX_TITULO),
      ...textoDoAviso(corpo, hidden),
      id: chave ?? (yield* random.uuidV4().pipe(Effect.orDie)),
      status: "open",
      createdAt: DateTime.formatIso(agora),
      quiet,
      ...(onlyOn === undefined ? {} : { onlyOn }),
    };
    const pedido = aviso.source.chat === true && aviso.kind === "needsYou" ? aviso.id : undefined;
    const repetido = yield* cadeado.withPermits(1)(
      Effect.gen(function* () {
        const lista = yield* lerLista;
        const aberto = lista.find(
          (item) => item.status === "open" && (item.id === aviso.id || mesmoAssunto(item, aviso)),
        );
        if (aberto === undefined) {
          yield* gravarLista(podar(juntar(lista, aviso), DateTime.toDateUtc(agora)), pedido);
        } else if (pedido !== undefined && !(yield* indice).pedidos.includes(pedido)) {
          yield* gravarLista(lista, pedido);
        }
        return aberto;
      }),
    );
    if (repetido !== undefined) {
      const { action: aberta } = repetido;
      if (
        (action?.type === "rule" || action?.type === "approval") &&
        !(aberta !== undefined && "requestId" in aberta && aberta.requestId === action.requestId)
      ) {
        yield* inteiros.esquecer([action.requestId]);
      }
      return repetido;
    }
    if (!quiet && onlyOn !== "computer") {
      yield* empurrar((token, id) => mensagemDoPush(aviso, token, id));
    }
    return aviso;
  });

  const atualizar: JocaAvisos["Service"]["atualizar"] = Effect.fn("JocaAvisos.atualizar")(
    function* (id, mudar) {
      const lista = yield* lerLista;
      const atual = lista.find((aviso) => aviso.id === id);
      if (atual === undefined) return yield* naoEncontrado(id);
      let novo = mudar(atual);
      if (novo !== atual) {
        // A shared notice that moved on to its next request calls again, under today's silence.
        const outroPedido = novo.status === "open" && pedidoDoAviso(novo) !== pedidoDoAviso(atual);
        if (outroPedido) {
          const agora = yield* DateTime.now;
          const quiet = calado(novo, yield* lerPreferencias, agora);
          // The next request is this computer's own, whatever brought the notice.
          const { fromCopy: _, ...daqui } = novo;
          novo = { ...daqui, quiet, ...(quiet ? {} : { calledAt: DateTime.formatIso(agora) }) };
        }
        yield* gravarLista(lista.map((aviso) => (aviso.id === id ? novo : aviso)));
        // Off the other devices once answered; a quiet next request cannot replace it there.
        if (atual.status === "open" && (novo.status !== "open" || (outroPedido && novo.quiet))) {
          yield* tirarDosOutros([atual]);
        }
        if (outroPedido && !novo.quiet) {
          yield* empurrar((token, ambiente) => mensagemDoPush(novo, token, ambiente));
        }
      }
      return novo;
    },
    cadeado.withPermits(1),
  );

  const chamarAdiados: JocaAvisos["Service"]["chamarAdiados"] = Effect.fn(
    "JocaAvisos.chamarAdiados",
  )(function* () {
    const agora = yield* DateTime.now;
    const preferencias = yield* lerPreferencias;
    const chamados = yield* cadeado.withPermits(1)(
      Effect.gen(function* () {
        const retido = yield* reterDaCopia;
        const lista = yield* lerLista;
        const nova = lista.map((aviso) =>
          aviso.quiet &&
          aviso.status === "open" &&
          aviso.kind === "needsYou" &&
          !(retido && aviso.fromCopy) &&
          !calado(aviso, preferencias, agora)
            ? { ...aviso, quiet: false, calledAt: DateTime.formatIso(agora) }
            : aviso,
        );
        const mudados = nova.filter((aviso, i) => aviso !== lista[i]);
        if (mudados.length > 0) yield* gravarLista(nova);
        return mudados;
      }),
    );
    for (const aviso of chamados) yield* empurrar((token, id) => mensagemDoPush(aviso, token, id));
  });

  const marcarVistos: JocaAvisos["Service"]["marcarVistos"] = Effect.fn("JocaAvisos.marcarVistos")(
    function* (ids) {
      const alvo = new Set(ids);
      const lista = yield* lerLista;
      // "Mark all as read" closes everything but what waits on a decision on its card: a proposal, an
      // agent's rule request, a payment, an approver enrolment. A thread approval stays answerable in its thread.
      const vistos = (aviso: JocaNotice) =>
        alvo.has(aviso.id) &&
        aviso.status === "open" &&
        aviso.action?.type !== "proposal" &&
        aviso.action?.type !== "rule" &&
        aviso.action?.type !== "payment" &&
        aviso.action?.type !== "permission" &&
        aviso.action?.type !== "missed" &&
        aviso.action?.type !== "vaultWait" &&
        aviso.action?.type !== "longRun" &&
        aviso.action?.type !== "approver";
      if (!lista.some(vistos)) return instantaneo(lista);
      const nova = lista.map((aviso) =>
        vistos(aviso) ? { ...aviso, status: "seen" as const } : aviso,
      );
      yield* gravarLista(nova);
      yield* tirarDosOutros(lista.filter(vistos));
      return instantaneo(nova);
    },
    cadeado.withPermits(1),
  );

  const mudancas: JocaAvisos["Service"]["mudancas"] = Stream.callback<JocaNoticesSnapshot>(
    (caixa) =>
      Effect.gen(function* () {
        const sinais = yield* Queue.sliding<void>(1);
        const ouvinte = () => {
          Queue.offerUnsafe(sinais, undefined);
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => ouvintes.add(ouvinte)),
          () => Effect.sync(() => ouvintes.delete(ouvinte)),
        );
        Queue.offerUnsafe(caixa, yield* ler);
        yield* Queue.take(sinais).pipe(
          Effect.andThen(ler),
          Effect.flatMap((snapshot) => Queue.offer(caixa, snapshot)),
          Effect.forever,
          Effect.forkScoped,
        );
      }),
    { bufferSize: 1, strategy: "sliding" },
  );

  const obter: JocaAvisos["Service"]["obter"] = Effect.fn("JocaAvisos.obter")(function* (id) {
    const aviso = (yield* lerLista).find((item) => item.id === id);
    return aviso === undefined ? yield* naoEncontrado(id) : aviso;
  });

  const abertosComPedido = lerLista.pipe(
    Effect.map((lista) =>
      lista.filter((aviso) => aviso.status === "open" && aviso.action !== undefined),
    ),
  );

  return JocaAvisos.of({
    criar,
    ler,
    mudancas,
    obter,
    todos: lerLista,
    abertos: Effect.map(indice, (atual) => atual.abertos),
    jaPedido: Effect.fn("JocaAvisos.jaPedido")(function* (chave) {
      return (yield* indice).pedidos.includes(chave);
    }),
    atualizar,
    marcarVistos,
    chamarAdiados,
    abertosComPedido: Effect.fn("JocaAvisos.abertosComPedido")(function* () {
      return yield* abertosComPedido;
    }),
    registarAparelho: Effect.fn("JocaAvisos.registarAparelho")(function* (input) {
      return yield* comContexto(registarAparelho(input));
    }),
    tirarAparelho: Effect.fn("JocaAvisos.tirarAparelho")(function* (token) {
      yield* comContexto(tirarAparelho(token));
    }),
    contarAparelhos: comContexto(contarAparelhos),
  });
});

export const layer = Layer.effect(JocaAvisos, make);
