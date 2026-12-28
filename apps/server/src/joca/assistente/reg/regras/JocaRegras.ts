// JOCA: REG — as regras do dono por tipo de ação e o travão que as aplica. Os ficheiros em
// <stateDir>/joca-reg/ leem-se UMA vez ao arrancar (o agente não as muda escrevendo no disco a
// meio) e só se gravam pelo dono (`atualizar`) ou nas mudanças dos pedidos. «Pedir» = recusa
// agora + aviso ao dono + licença de uso único para a chamada idêntica.
import {
  type JocaActionKind,
  type JocaActionRules,
  type JocaChatAlways,
  type JocaLogOrigin,
  type JocaPermissionError,
  JocaRegError,
  type JocaRoutineError,
  type JocaRulesSnapshot,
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
import * as ServerSettings from "../../../../serverSettings.ts";
import * as ThreadManagementService from "../../../../orchestration-v2/ThreadManagementService.ts";
import * as JocaAvisos from "../../rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../../../assistentes/JocaAssistentes.ts";
import { oQueSeViu, type Visto } from "../../../permissoes/pagina.ts";
import * as JocaPermissoes from "../../../permissoes/JocaPermissoes.ts";
import { cobre } from "../../../permissoes/familia.ts";
import {
  definirRegrasDoOutroLado,
  type RegrasDoOutroLado,
} from "../../../permissoes/regrasRegisto.ts";
import { MOTIVO_ORDEM_POR_CONFIRMAR, MOTIVO_ORDEM_RECUSADA } from "../../../permissoes/frases.ts";
import type { Ordem } from "../../../permissoes/ordens.ts";
import { dizerAoFio } from "../../../copias/guardados.ts";
import { MOTIVO_POR_LER, pedidoPorInteiro } from "../../../avisos/pedido.ts";
import { type Lingua, linguaDaPessoa } from "../../../gasto/frases.ts";
import { naLingua } from "../../../permissoes/cartao.ts";
import { detetorDeCartoes } from "../limites/ligacoes.ts";
import { eFioRestritoDoJoca, idDoProjetoDoJoca } from "../../rotinas/projeto.ts";
import { limparSegredos } from "../segredos.ts";
import { acaoNoGithub } from "../../../github/chamada.ts";
import { regraDoGithub } from "../../../github/regraRegisto.ts";
import {
  type AcaoParaODono,
  type EntradaNova,
  JOCA_REG_DIR,
  JOCA_REG_PEDIDO_EXPIRY_MS,
  JocaRegisto,
  JocaRegras,
  type PedidoAoTravao,
  PedidoDeRegra,
  type VereditoDoTravao,
} from "../tipos.ts";
import {
  type Classificacao,
  classificar,
  FERRAMENTAS_COM_APROVACAO_PROPRIA,
} from "./classificar.ts";
import { chaveDoPedido, consumir, marcaDoEnvio, podar, procurar } from "./licencas.ts";
import { dizerDaOrdem, textoDaOrdem, tituloDaOrdem } from "./ordem.ts";
import { aplicarPatch, lerRegrasDoDisco, regraEfetiva } from "./regra.ts";

const VERBOS: Record<JocaActionKind, string> = {
  send: "enviar",
  delete: "apagar",
  publish: "publicar",
  pay: "pagar",
  buy: "comprar",
};

const VERBOS_EM_INGLES: Record<JocaActionKind, string> = {
  send: "send",
  delete: "delete",
  publish: "publish",
  pay: "pay",
  buy: "buy",
};

const tituloDoPedido = (lingua: Lingua, oQueFaz: string, quem: "chat" | "joca" | "fundo") =>
  lingua === "pt"
    ? `${{ chat: "Um chat", joca: "O JOCA", fundo: "Um programa em segundo plano" }[quem]} pede para ${oQueFaz}`
    : `${{ chat: "A chat", joca: "JOCA", fundo: "A program in the background" }[quem]} asks to ${oQueFaz}`;

const PERMITIR: VereditoDoTravao = { _tag: "Permitir" };
const MOTIVO_PEDIR =
  "Esta ação precisa do OK do dono (regra «pedir»). Pedido enviado; espera pela resposta e não tentes outra via.";
const MOTIVO_PROTEGER =
  "As regras, os limites e o cofre do JOCA só os muda o dono, nas Definições.";
const MOTIVO_ERRO = "As regras do JOCA não responderam; tenta mais tarde.";
const MOTIVO_CARTAO = "Este pedido leva o número de um cartão guardado; recusado.";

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
const motivoBloqueio = (tipo: JocaActionKind) =>
  `O dono bloqueou «${VERBOS[tipo]}» nas regras do JOCA.`;

const dizerQueFicou = (descricao: string) =>
  `[Joca Studio] O dono permitiu isto sempre neste chat: ${descricao}. Repete agora a chamada e continua.`;

const MAX_FIOS = 2000;
/** Of one chat, waiting for the owner: more are not read, only clicked through. */
const MAX_ABERTOS_POR_FIO = 5;
/** A request without the commits it is about: the same one again, after another commit. */
const semVersao = (descricao: string) =>
  descricao.replaceAll(/\b(?:versão|version) [0-9a-f]{7}\b/gu, "");
const MAX_SNAPSHOTS = 50;
const MAX_TITULO = 120;

/** What `pedir` asks about, and how the other half of the approvals knows it. */
type OQuePede = Pick<AcaoParaODono, "envios" | "versoes"> & {
  readonly oQueFaz?: string;
  readonly tambem?: string | null;
  /** A «sim» given while an assistant answered for the chat counts here too. */
  readonly cruza?: boolean;
  readonly noChat?: JocaChatAlways;
  readonly pedeEmYolo?: boolean;
};

type Fio =
  | { readonly tipo: "fora"; readonly origem: JocaLogOrigin }
  | { readonly tipo: "joca" | "rotina"; readonly origem: JocaLogOrigin };

const FicheiroRegras = Schema.Struct({
  versao: Schema.Literal(1),
  regras: Schema.Unknown,
  atualizadoEm: Schema.NullOr(Schema.String),
});
const decodeFicheiroRegras = Schema.decodeUnknownOption(FicheiroRegras);
/** `tipo` null: it only reaches something. */
type ClasseDoPedido = Pick<Classificacao, "descricao"> & {
  readonly tipo: Classificacao["tipo"] | null;
};
const decodePedido = Schema.decodeUnknownOption(PedidoDeRegra);

const lembrar = <K, V>(mapa: Map<K, V>, chave: K, valor: V, maximo: number) => {
  mapa.delete(chave);
  mapa.set(chave, valor);
  if (mapa.size > maximo) mapa.delete(mapa.keys().next().value!);
};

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
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const settings = yield* ServerSettings.ServerSettingsService;
  const lingua = settings.getSettings.pipe(
    Effect.map(linguaDaPessoa),
    Effect.orElseSucceed(() => "en" as const),
  );

  const pasta = path.join(config.stateDir, JOCA_REG_DIR);
  const ficheiroRegras = path.join(pasta, "regras.json");
  const ficheiroPedidos = path.join(pasta, "pedidos.json");

  const lerFicheiro = (caminho: string) =>
    fileSystem.readFileString(caminho).pipe(
      Effect.map((texto): unknown => JSON.parse(texto)),
      Effect.catchCause((cause) =>
        fileSystem.exists(caminho).pipe(
          Effect.orElseSucceed(() => true),
          Effect.flatMap((existe) =>
            existe
              ? Effect.logWarning("JOCA could not read a rules file; using the defaults", {
                  caminho,
                  cause,
                })
              : Effect.void,
          ),
          Effect.as(undefined),
        ),
      ),
    );

  const disco = yield* lerFicheiro(ficheiroRegras);
  let regras: JocaActionRules = lerRegrasDoDisco(disco);
  let atualizadoEm: string | null = Option.match(decodeFicheiroRegras(disco), {
    onNone: () => null,
    onSome: (ficheiro) =>
      ficheiro.atualizadoEm !== null && !Number.isNaN(Date.parse(ficheiro.atualizadoEm))
        ? ficheiro.atualizadoEm
        : null,
  });
  const discoPedidos = yield* lerFicheiro(ficheiroPedidos);
  let pedidos: ReadonlyArray<PedidoDeRegra> = Array.isArray(
    (discoPedidos as { pedidos?: unknown } | undefined)?.pedidos,
  )
    ? (discoPedidos as { pedidos: ReadonlyArray<unknown> }).pedidos.flatMap((valor) =>
        Option.toArray(decodePedido(valor)),
      )
    : [];

  const cadeado = yield* Semaphore.make(1);
  const fios = new Map<ThreadId, Fio>();
  const vistos = new Map<ThreadId, Visto>();

  const gravar = (caminho: string, valor: unknown) =>
    fileSystem.makeDirectory(pasta, { recursive: true, mode: 0o700 }).pipe(
      Effect.andThen(
        fileSystem.writeFileString(`${caminho}.tmp`, JSON.stringify(valor, null, 2), {
          mode: 0o600,
        }),
      ),
      Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
      Effect.mapError(
        () =>
          // oxlint-disable-next-line t3code/require-error-cause -- JOCA: wire error with no cause field; the detail says what failed
          new JocaRegError({ reason: "io", detail: `Could not write ${path.basename(caminho)}.` }),
      ),
    );
  const gravarPedidos = (novos: ReadonlyArray<PedidoDeRegra>) =>
    gravar(ficheiroPedidos, { versao: 1, pedidos: novos }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          pedidos = novos;
        }),
      ),
    );

  const agora = Clock.currentTimeMillis;
  const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));

  /** Once per thread; a lookup that fails is JOCA's chat (all rules apply) and is not kept. */
  const fioDe = Effect.fn("JocaRegras.fioDe")(
    function* (threadId: ThreadId) {
      const guardado = fios.get(threadId);
      if (guardado !== undefined) return guardado;
      const id = yield* idDoJoca;
      const fora = (title: string): Fio => ({
        tipo: "fora",
        origem: { type: "chat", threadId, title: title.slice(0, 120) },
      });
      if (Option.isNone(id)) {
        const chat = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
        if (chat === null) return fora("");
        lembrar(fios, threadId, fora(chat.title), MAX_FIOS);
        return fora(chat.title);
      }
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return yield* Effect.fail("missing thread" as const);
      const fio: Fio =
        shell.projectId !== id.value
          ? fora(shell.title)
          : eFioRestritoDoJoca(shell, id.value)
            ? {
                tipo: "rotina",
                origem: {
                  type: "routine",
                  routineId: null,
                  name: shell.title.slice(0, 80),
                  threadId,
                },
              }
            : {
                tipo: "joca",
                origem: { type: "chat", threadId, title: shell.title.slice(0, 120) },
              };
      lembrar(fios, threadId, fio, MAX_FIOS);
      return fio;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA's rules could not read a thread; applying them", {
            threadId,
            cause,
          }).pipe(
            Effect.as<Fio>({
              tipo: "joca",
              origem: { type: "chat", threadId, title: "" },
            }),
          ),
        ),
      ),
  );

  const eRotina = (threadId: ThreadId) =>
    assistentes
      .autoridadeDoFio(threadId)
      .pipe(Effect.map((a) => a.tipo === "assistente" && a.papel === "routine"));

  const anotar = (entrada: EntradaNova) => registo.registar(entrada);
  const anotarVeredito = (
    pedido: PedidoAoTravao,
    origem: JocaLogOrigin,
    classe: ClasseDoPedido,
    result: "ok" | "blocked" | "asked",
    detail?: string,
  ) =>
    Effect.flatMap(lingua, (qual) =>
      anotar({
        origin: origem,
        kind: "rule",
        action: naLingua(classe.descricao, qual),
        actionKind: classe.tipo === "proteger" ? null : classe.tipo,
        result,
        threadId: pedido.threadId,
        ...(detail === undefined ? {} : { detail }),
      }),
    );

  const aprovadoPorTi = Effect.map(lingua, (qual) =>
    qual === "pt" ? "Aprovado por ti (uma vez)." : "Approved by you (once).",
  );

  const sempreNesteChat = Effect.map(lingua, (qual) =>
    qual === "pt" ? "Permitido por ti sempre neste chat." : "Always allowed by you in this chat.",
  );

  /**
   * One card for each order, however many actions and chats wait for it. The answer is kept with
   * the message, so the same words sent again are another order. Called with the lock taken.
   */
  const criarOrdem = Effect.fn("JocaRegras.criarOrdem")(function* (
    { threadId, superficie, ferramenta }: Parameters<RegrasDoOutroLado["pedirOrdem"]>[0],
    vista: Ordem,
  ): Effect.fn.Return<VereditoDoTravao, JocaRegError | JocaPermissionError | JocaRoutineError> {
    // The owner may have answered while this waited for its turn.
    const modo = yield* permissoes.modoYolo(threadId);
    if (modo.tipo === "sim") return { _tag: "Permitir", aprovada: true };
    if (modo.tipo === "recusada") return { _tag: "Bloquear", motivo: MOTIVO_ORDEM_RECUSADA };
    const ordem = modo.tipo === "falta" ? modo.ordem : vista;
    const momento = yield* agora;
    const chave = `ordem:${ordem.messageId}`;
    const aberto = procurar(pedidos, chave, momento);
    const pedida = (noticeId: string) =>
      ({ _tag: "Pedir", motivo: MOTIVO_ORDEM_POR_CONFIRMAR, noticeId }) as const;
    if (aberto?.ordem !== undefined) {
      const { esperam } = aberto.ordem;
      if (!esperam.includes(threadId)) {
        const espera = { ...aberto.ordem, esperam: [...esperam, threadId] };
        yield* gravarPedidos(pedidos.map((um) => (um === aberto ? { ...um, ordem: espera } : um)));
      }
      return pedida(aberto.noticeId);
    }
    const id = yield* random.uuidV4().pipe(Effect.orDie);
    const expiraEm = iso(momento + JOCA_REG_PEDIDO_EXPIRY_MS);
    const qual = yield* lingua;
    const descrita = yield* permissoes.descreverOrdem(ordem);
    const titulo = tituloDaOrdem(descrita, ordem.threadId === threadId, qual);
    const aviso = yield* avisos.criar({
      kind: "needsYou",
      title: titulo.slice(0, MAX_TITULO),
      // Hidden for good: it is read, never run, so nobody has to show a secret to answer.
      body: textoDaOrdem(limparSegredos(descrita.texto), qual),
      urgent: true,
      source: { type: "rule" },
      target: { environmentId: null, threadId },
      // The clients know no notice without a kind; `order` says what it is.
      action: { type: "rule", requestId: id, threadId, actionKind: "send", order: true },
      expiresAt: expiraEm,
    });
    const descricao = limparSegredos(titulo).slice(0, 300);
    yield* gravarPedidos([
      ...pedidos,
      {
        id,
        noticeId: aviso.id,
        chave,
        threadId,
        superficie,
        ferramenta,
        tipo: null,
        descricao,
        ordem: { messageId: ordem.messageId, threadId: ordem.threadId, esperam: [threadId] },
        estado: "aberto",
        criadoEm: iso(momento),
        expiraEm,
      },
    ]);
    const { origem } = yield* fioDe(threadId);
    yield* anotar({
      origin: origem,
      kind: "rule",
      action: descricao,
      actionKind: null,
      result: "asked",
      threadId,
    });
    return pedida(aviso.id);
  });

  const pedir = (
    pedido: PedidoAoTravao,
    origem: JocaLogOrigin,
    tipo: JocaActionKind | null,
    classe: ClasseDoPedido,
    deFora = false,
    {
      envios: enderecos,
      versoes,
      oQueFaz,
      tambem,
      cruza = false,
      noChat = { everyTime: true },
      pedeEmYolo,
    }: OQuePede = {},
  ) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        const momento = yield* agora;
        const chave = chaveDoPedido(pedido, versoes);
        const achado = procurar(pedidos, chave, momento);
        if (achado?.estado === "aprovado") {
          yield* gravarPedidos(consumir(pedidos, achado.id));
          yield* anotarVeredito(pedido, origem, classe, "ok", yield* aprovadoPorTi);
          return PERMITIR;
        }
        if (achado !== undefined) {
          return { _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId: achado.noticeId } as const;
        }
        const noOutroLado = cruza ? yield* permissoes.gastarSim(pedido.threadId, chave) : null;
        if (noOutroLado === "sim") {
          yield* anotarVeredito(pedido, origem, classe, "ok", yield* aprovadoPorTi);
          return PERMITIR;
        }
        if (noOutroLado !== null) {
          return { _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId: noOutroLado.noticeId } as const;
        }
        if (yield* permissoes.cobreNoChat(pedido.threadId, noChat)) {
          yield* anotarVeredito(pedido, origem, classe, "ok", yield* sempreNesteChat);
          return PERMITIR;
        }
        const modo = yield* permissoes.modoYolo(pedido.threadId);
        if (modo.tipo === "recusada") {
          yield* anotarVeredito(pedido, origem, classe, "blocked", MOTIVO_ORDEM_RECUSADA);
          return { _tag: "Bloquear", motivo: MOTIVO_ORDEM_RECUSADA } as const;
        }
        if (modo.tipo === "falta" && pedeEmYolo !== true && tipo !== "pay" && tipo !== "buy") {
          return yield* criarOrdem(pedido, modo.ordem);
        }
        const id = yield* random.uuidV4().pipe(Effect.orDie);
        const expiraEm = iso(momento + JOCA_REG_PEDIDO_EXPIRY_MS);
        const qual = yield* lingua;
        const frase = naLingua(classe.descricao, qual);
        const oPedido = pedidoPorInteiro(pedido, frase, classe.descricao);
        if (oPedido === null) {
          yield* anotarVeredito(pedido, origem, classe, "blocked");
          return { _tag: "Bloquear", motivo: MOTIVO_POR_LER } as const;
        }
        const aviso = yield* avisos.criar({
          kind: "needsYou",
          title: tituloDoPedido(
            qual,
            oQueFaz ?? (tipo === null ? "" : (qual === "pt" ? VERBOS : VERBOS_EM_INGLES)[tipo]),
            pedido.deFundo === true ? "fundo" : deFora ? "chat" : "joca",
          ).slice(0, MAX_TITULO),
          body: oPedido.mostrado,
          inteiro: { text: oPedido.inteiro, masked: oPedido.tapado },
          urgent: true,
          source: { type: "rule" },
          target: { environmentId: null, threadId: pedido.threadId },
          action: {
            type: "rule",
            requestId: id,
            threadId: pedido.threadId,
            // The clients know no notice without a kind; the title says what it is.
            actionKind: tipo ?? "send",
          },
          expiresAt: expiraEm,
          ...JocaPermissoes.escolhaNoChat(noChat, qual),
        });
        // It could not be kept whole, so nobody could say yes to it.
        if (aviso.incomplete === true && aviso.hidden === undefined) {
          yield* avisos.atualizar(aviso.id, (antigo) => ({ ...antigo, status: "expired" }));
          yield* anotarVeredito(pedido, origem, classe, "blocked");
          return { _tag: "Bloquear", motivo: MOTIVO_POR_LER } as const;
        }
        const limpa = limparSegredos(frase);
        const descricao = limpa.length <= 300 ? limpa : `${limpa.slice(0, 299)}…`;
        const envios = enderecos?.map(marcaDoEnvio);
        const abertos = pedidos.filter((outro) => outro.estado === "aberto");
        const doFio = abertos.filter((outro) => outro.threadId === pedido.threadId);
        const assunto = semVersao(descricao);
        const substituidos = abertos.filter(
          (outro) =>
            // One card at a time for a branch, whichever chat its push comes from.
            (envios !== undefined &&
              outro.envios !== undefined &&
              outro.envios.every((envio) => envios.includes(envio))) ||
            (outro.threadId === pedido.threadId &&
              assunto !== descricao &&
              outro.tipo === tipo &&
              outro.ferramenta === pedido.ferramenta &&
              semVersao(outro.descricao) === assunto),
        );
        const restantes = doFio.filter((outro) => !substituidos.includes(outro));
        const aFechar = [
          ...substituidos,
          ...restantes.slice(0, Math.max(0, restantes.length - MAX_ABERTOS_POR_FIO + 1)),
        ];
        yield* gravarPedidos([
          ...pedidos.map((outro) =>
            aFechar.includes(outro) ? { ...outro, estado: "expirou" as const } : outro,
          ),
          {
            id,
            noticeId: aviso.id,
            chave,
            ...(tambem == null ? {} : { tambem }),
            threadId: pedido.threadId,
            superficie: pedido.superficie,
            ferramenta: pedido.ferramenta,
            tipo,
            descricao,
            ...(envios === undefined ? {} : { envios }),
            ...(pedido.deFundo === true ? { deFundo: true } : {}),
            noChat,
            ...(pedeEmYolo === undefined ? {} : { pedeEmYolo }),
            estado: "aberto",
            criadoEm: iso(momento),
            expiraEm,
          },
        ]);
        yield* anotarExpirados(aFechar);
        yield* Effect.forEach(
          aFechar,
          ({ noticeId }) =>
            avisos
              .atualizar(noticeId, (antigo) =>
                antigo.status === "open" ? { ...antigo, status: "expired" } : antigo,
              )
              .pipe(
                Effect.catch((error) =>
                  Effect.logWarning("JOCA could not close a replaced rule request", { error }),
                ),
              ),
          { discard: true },
        );
        yield* anotarVeredito(pedido, origem, classe, "asked");
        return { _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId: aviso.id } as const;
      }),
    );

  const perguntar = (
    pedido: PedidoAoTravao,
    fio: Fio,
    acao: OQuePede & { readonly tipo: JocaActionKind | null; readonly descricao: string },
  ) => {
    const classe = { tipo: acao.tipo, descricao: acao.descricao };
    if (acao.tipo !== null && fio.tipo !== "fora" && regraEfetiva(regras, acao.tipo) === "block") {
      const motivo = motivoBloqueio(acao.tipo);
      return anotarVeredito(pedido, fio.origem, classe, "blocked", motivo).pipe(
        Effect.as<VereditoDoTravao>({ _tag: "Bloquear", motivo }),
      );
    }
    return pedir(pedido, fio.origem, acao.tipo, classe, fio.tipo === "fora", acao);
  };

  const falhaBloqueia = <A, E>(
    effect: Effect.Effect<A, E>,
    pedido: Pick<PedidoAoTravao, "ferramenta">,
  ): Effect.Effect<A | VereditoDoTravao> =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA's rules failed; blocking the call", {
          ferramenta: pedido.ferramenta,
          cause,
        }).pipe(Effect.as<VereditoDoTravao>({ _tag: "Bloquear", motivo: MOTIVO_ERRO })),
      ),
    );

  /**
   * What the owner turned off for JOCA before it was an assistant, looked at before YOLO mode lets
   * anything through: the mode takes away questions, not refusals.
   */
  const desligadoEmYolo = Effect.fnUntraced(function* (
    pedido: PedidoAoTravao,
    fio: Fio,
    acao?: AcaoParaODono,
  ) {
    if (
      fio.tipo === "fora" ||
      (yield* permissoes.modoYolo(pedido.threadId)).tipo === "nao" ||
      (yield* assistentes.autoridadeDoFio(pedido.threadId)).tipo !== "nenhuma"
    ) {
      return null;
    }
    const classe = acao === undefined ? classificar(pedido) : null;
    const doDono = acao ?? (yield* acaoNoGithub(pedido));
    const recusar = (qual: ClasseDoPedido, motivo: string) =>
      anotarVeredito(pedido, fio.origem, qual, "blocked", motivo).pipe(
        Effect.as<VereditoDoTravao>({ _tag: "Bloquear", motivo }),
      );
    if (classe?.tipo === "proteger") return yield* recusar(classe, MOTIVO_PROTEGER);
    for (const uma of [doDono, classe]) {
      if (uma === null || uma.tipo === "proteger") continue;
      if (regraEfetiva(regras, uma.tipo) === "block") {
        return yield* recusar(uma, motivoBloqueio(uma.tipo));
      }
    }
    return null;
  });

  const pedirAoDono: JocaRegras["Service"]["pedirAoDono"] = Effect.fn("JocaRegras.pedirAoDono")(
    function* (pedido: PedidoAoTravao, acao: AcaoParaODono) {
      const deFundo = pedido.deFundo === true;
      const desligado = yield* desligadoEmYolo(pedido, yield* fioDe(pedido.threadId), acao);
      if (desligado !== null) return desligado;
      const avaliacao = yield* permissoes.avaliar(pedido, { doDono: acao, soRecusar: deFundo });
      if (avaliacao._tag !== "Fora") return avaliacao;
      const fio = yield* fioDe(pedido.threadId);
      // «pedir» on a JOCA chat already asked about this same call before its handler ran.
      if (
        !deFundo &&
        fio.tipo === "joca" &&
        regraEfetiva(regras, acao.tipo) === "ask" &&
        classificar(pedido) !== null
      ) {
        return PERMITIR;
      }
      return yield* perguntar(pedido, fio, { ...acao, cruza: !deFundo });
    },
    falhaBloqueia,
  );

  const decidir: JocaRegras["Service"]["decidir"] = Effect.fn("JocaRegras.decidir")(function* (
    pedido: PedidoAoTravao,
  ) {
    const fio = yield* fioDe(pedido.threadId);
    // COFRE-SRV: a saved card's number never leaves through a tool, in any thread.
    if (levaCartaoGuardado(pedido.argumentos)) {
      yield* anotar({
        origin: fio.tipo === "fora" ? { type: "system" } : fio.origem,
        kind: "rule",
        action: `${pedido.ferramenta}: número de um cartão guardado`.slice(0, 200),
        actionKind: null,
        result: "blocked",
        threadId: pedido.threadId,
      });
      return { _tag: "Bloquear", motivo: MOTIVO_CARTAO } as const;
    }
    const desligado = yield* desligadoEmYolo(pedido, fio);
    if (desligado !== null) return desligado;
    // An assistant's chat follows that assistant's permissions, the GitHub rule included; what is
    // below is for normal chats and a JOCA not imported yet. A routine of JOCA's still asks for
    // the rest through JocaRotinasMotor.
    const avaliacao = yield* permissoes.avaliar(pedido, {
      visto: vistos.get(pedido.threadId),
      soRecusar: fio.tipo === "rotina" && (yield* eRotina(pedido.threadId)),
    });
    if (avaliacao._tag !== "Fora") return avaliacao;
    const noGithub = yield* acaoNoGithub(pedido);
    if (noGithub !== null) {
      const veredito = yield* perguntar(pedido, fio, { ...noGithub, cruza: true });
      // Whatever is let through here has to pass Git's own hook too.
      if (veredito._tag === "Permitir") {
        yield* regraDoGithub()?.deixarPassar(pedido, noGithub.passes) ?? Effect.void;
      }
      return veredito;
    }
    if (fio.tipo === "fora") return PERMITIR;
    // JOCA: JOCA-CHEFE — o dono libertou todo o acesso ao JOCA (os limites de não programar são recomendação em identidade.ts).
    const classe = classificar(pedido, vistos.get(pedido.threadId)?.nomes);
    if (classe === null) return PERMITIR;
    const bloquear = (motivo: string) =>
      anotarVeredito(pedido, fio.origem, classe, "blocked", motivo).pipe(
        Effect.as<VereditoDoTravao>({ _tag: "Bloquear", motivo }),
      );
    if (classe.tipo === "proteger") return yield* bloquear(MOTIVO_PROTEGER);
    const tipo = classe.tipo;
    const regra = regraEfetiva(regras, tipo);
    if (regra === "block") return yield* bloquear(motivoBloqueio(tipo));
    // Routines already ask for every write (ROT); tools with their own approval ask themselves.
    if (fio.tipo === "rotina" || FERRAMENTAS_COM_APROVACAO_PROPRIA.has(pedido.ferramenta)) {
      return PERMITIR;
    }
    if (regra === "allow" && classe.pedirSempre !== true) {
      yield* anotarVeredito(pedido, fio.origem, classe, "ok");
      return PERMITIR;
    }
    return yield* pedir(pedido, fio.origem, tipo, classe, false, {
      noChat:
        tipo === "send"
          ? yield* permissoes.noChatDaChamada(pedido, vistos.get(pedido.threadId))
          : { everyTime: true },
    });
  }, falhaBloqueia);

  const avisarFio = Effect.fn("JocaRegras.avisarFio")(function* (
    { threadId }: PedidoDeRegra,
    texto: string,
  ) {
    const id = `joca-reg:${yield* random.uuidV4().pipe(Effect.orDie)}`;
    yield* dizerAoFio(sql, threads, { threadId, id, texto });
  });

  const gastarSim: RegrasDoOutroLado["gastarSim"] = (chaves, desde) =>
    cadeado
      .withPermits(1)(
        Effect.gen(function* () {
          const momento = yield* agora;
          const achados = chaves.flatMap((chave) => procurar(pedidos, chave, momento) ?? []);
          const aprovado = achados.find(({ estado }) => estado === "aprovado");
          if (aprovado === undefined) {
            return achados[0] === undefined ? null : { noticeId: achados[0].noticeId };
          }
          const dadoEm = Date.parse(aprovado.expiraEm) - JOCA_REG_PEDIDO_EXPIRY_MS;
          if (dadoEm <= desde) {
            yield* gravarPedidos(
              pedidos.map((um) => (um === aprovado ? { ...um, estado: "expirou" as const } : um)),
            );
            return null;
          }
          yield* gravarPedidos(consumir(pedidos, aprovado.id));
          return "sim" as const;
        }),
      )
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("JOCA could not spend a yes; asking again", { error }).pipe(
            Effect.as(null),
          ),
        ),
      );

  const pedirSemDono: RegrasDoOutroLado["pedirSemDono"] = Effect.fn("JocaRegras.pedirSemDono")(
    function* (pedido, acao) {
      return yield* perguntar(pedido, yield* fioDe(pedido.threadId), acao);
    },
    falhaBloqueia,
  );
  const pedirOrdem: RegrasDoOutroLado["pedirOrdem"] = (pedido, ordem) =>
    falhaBloqueia(cadeado.withPermits(1)(criarOrdem(pedido, ordem)), pedido);

  /** Closes the open requests that need no answer any more; whoever repeats the call is let through. */
  const fecharAprovados = Effect.fn("JocaRegras.fecharAprovados")(
    function* (
      quais: (pedido: PedidoDeRegra) => Effect.Effect<boolean>,
      porque: Effect.Effect<string>,
      dizer: (descricao: string) => string,
    ) {
      const libertos = yield* cadeado.withPermits(1)(
        Effect.gen(function* () {
          const momento = yield* agora;
          const cobertos = yield* Effect.filter(
            pedidos.filter(
              ({ estado, expiraEm }) => estado === "aberto" && Date.parse(expiraEm) > momento,
            ),
            quais,
          );
          if (cobertos.length > 0) {
            yield* gravarPedidos(
              pedidos.map((um) =>
                cobertos.includes(um) ? { ...um, estado: "usado" as const } : um,
              ),
            );
          }
          return cobertos;
        }),
      );
      for (const pedido of libertos) {
        yield* avisos.atualizar(pedido.noticeId, (antigo) => ({ ...antigo, status: "approved" }));
        yield* anotar({
          origin: { type: "owner" },
          kind: "rule",
          action: pedido.descricao,
          actionKind: pedido.tipo,
          result: "approved",
          threadId: pedido.threadId,
          detail: yield* porque,
        });
        // The chat made no such call: there is nothing there for it to repeat.
        if (pedido.deFundo !== true) yield* avisarFio(pedido, dizer(pedido.descricao));
      }
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("JOCA could not close the requests a chat no longer needs", { cause }),
    ),
  );

  const libertar: RegrasDoOutroLado["libertar"] = (threadId, familias) =>
    fecharAprovados(
      (pedido) =>
        Effect.succeed(
          pedido.threadId === threadId &&
            pedido.noChat !== undefined &&
            cobre(familias, pedido.noChat),
        ),
      sempreNesteChat,
      dizerQueFicou,
    );

  const libertarEmYolo: RegrasDoOutroLado["libertarEmYolo"] = fecharAprovados(
    // One nobody looked into may be a payment.
    ({ threadId, tipo, pedeEmYolo = tipo === null }) =>
      pedeEmYolo || tipo === "pay" || tipo === "buy"
        ? Effect.succeed(false)
        : permissoes.emYolo(threadId),
    Effect.map(lingua, JocaPermissoes.correuEmYolo),
    JocaPermissoes.dizerQueLigouYolo,
  );

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      definirRegrasDoOutroLado({ gastarSim, pedirSemDono, pedirOrdem, libertar, libertarEmYolo }),
    ),
    (tirar) => Effect.sync(tirar),
  );

  const observar: JocaRegras["Service"]["observar"] = (pedido, resultado) =>
    Effect.sync(() => {
      const visto = oQueSeViu(
        pedido.ferramenta,
        pedido.argumentos,
        resultado,
        vistos.get(pedido.threadId),
      );
      if (visto !== null) lembrar(vistos, pedido.threadId, visto, MAX_SNAPSHOTS);
    });

  const decidirPedido: JocaRegras["Service"]["decidirPedido"] = Effect.fn(
    "JocaRegras.decidirPedido",
  )(function* ({ requestId, decision, sempreNoChat = false }) {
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
        if (
          decision === "approve" &&
          sempreNoChat &&
          (pedido.noChat === undefined || !("families" in pedido.noChat))
        ) {
          return yield* new JocaRegError({
            reason: "invalid",
            detail:
              (yield* lingua) === "pt" ? "Isto pede-se sempre." : "This is asked for every time.",
          });
        }
        if (pedido.ordem !== undefined) {
          // Kept first: if this stops half way, the owner is asked again rather than ignored.
          yield* permissoes
            .responderOrdem(pedido.ordem, decision === "approve")
            .pipe(Effect.mapError(({ detail }) => new JocaRegError({ reason: "io", detail })));
        }
        const novo: PedidoDeRegra =
          pedido.ordem !== undefined && decision === "approve"
            ? { ...pedido, estado: "usado" }
            : decision === "approve"
              ? {
                  ...pedido,
                  estado: "aprovado",
                  expiraEm: iso(momento + JOCA_REG_PEDIDO_EXPIRY_MS),
                }
              : { ...pedido, estado: "recusado" };
        yield* gravarPedidos(
          pedidos.map((candidato) => (candidato.id === requestId ? novo : candidato)),
        );
        return novo;
      }),
    );
    yield* anotar({
      origin: { type: "owner" },
      kind: "rule",
      action: decidido.descricao,
      actionKind: decidido.tipo,
      result: decision === "approve" ? "approved" : "declined",
      threadId: decidido.threadId,
    });
    const sempre = decision === "approve" && sempreNoChat ? decidido.noChat : undefined;
    if (sempre !== undefined) {
      yield* permissoes
        .permitirNoChat({ threadId: decidido.threadId, noChat: sempre, by: "owner" })
        .pipe(Effect.mapError(({ detail }) => new JocaRegError({ reason: "io", detail })));
      // It no longer needs its own yes, which would outlive what was allowed if that is taken back.
      yield* cadeado.withPermits(1)(
        Effect.suspend(() => gravarPedidos(consumir(pedidos, decidido.id))),
      );
    }
    if (decidido.ordem !== undefined) {
      const dito = dizerDaOrdem(decision === "approve");
      yield* Effect.forEach(
        decidido.ordem.esperam,
        (threadId) => avisarFio({ ...decidido, threadId }, dito),
        { discard: true },
      );
      return;
    }
    // The chat made no such call: there is nothing there for it to repeat.
    if (decidido.deFundo === true) return;
    yield* avisarFio(
      decidido,
      sempre !== undefined
        ? dizerQueFicou(decidido.descricao)
        : decision === "approve"
          ? `[Joca Studio] O dono aprovou: ${decidido.descricao}. Faz agora exatamente a mesma chamada; a aprovação vale uma vez.`
          : `[Joca Studio] O dono recusou: ${decidido.descricao}. Não tentes por outra via.`,
    );
  });

  const anotarExpirados = (expirados: ReadonlyArray<PedidoDeRegra>) =>
    Effect.forEach(
      expirados,
      (pedido) =>
        anotar({
          origin: { type: "system" },
          kind: "rule",
          action: pedido.descricao,
          actionKind: pedido.tipo,
          result: "expired",
          threadId: pedido.threadId,
        }),
      { discard: true },
    );

  const expirarPedido: JocaRegras["Service"]["expirarPedido"] = (requestId) =>
    cadeado
      .withPermits(1)(
        Effect.gen(function* () {
          const pedido = pedidos.find((candidato) => candidato.id === requestId);
          if (
            pedido === undefined ||
            (pedido.estado !== "aberto" && pedido.estado !== "aprovado")
          ) {
            return [];
          }
          const expirado: PedidoDeRegra = { ...pedido, estado: "expirou" };
          yield* gravarPedidos(
            pedidos.map((candidato) => (candidato.id === requestId ? expirado : candidato)),
          );
          return [expirado];
        }),
      )
      .pipe(
        Effect.flatMap(anotarExpirados),
        Effect.catch((error) =>
          Effect.logWarning("JOCA could not expire a rule request", { requestId, error }),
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

  const ler: JocaRegras["Service"]["ler"] = Effect.gen(function* () {
    const momento = yield* agora;
    const snapshot: JocaRulesSnapshot = {
      rules: regras,
      updatedAt: atualizadoEm,
      pendingCount: pedidos.filter(
        (pedido) => pedido.estado === "aberto" && Date.parse(pedido.expiraEm) > momento,
      ).length,
    };
    return snapshot;
  });

  const atualizar: JocaRegras["Service"]["atualizar"] = Effect.fn("JocaRegras.atualizar")(
    function* (patch) {
      const anteriores = regras;
      yield* cadeado.withPermits(1)(
        Effect.gen(function* () {
          const novas = aplicarPatch(regras, patch);
          const quando = iso(yield* agora);
          yield* gravar(ficheiroRegras, { versao: 1, regras: novas, atualizadoEm: quando });
          regras = novas;
          atualizadoEm = quando;
        }),
      );
      const mudou = (Object.keys(regras) as Array<JocaActionKind>)
        .filter((tipo) => regras[tipo] !== anteriores[tipo])
        .map((tipo) => `${VERBOS[tipo]}: ${regras[tipo]}`);
      if (mudou.length > 0) {
        yield* anotar({
          origin: { type: "owner" },
          kind: "rule",
          action: `Regras do JOCA: ${mudou.join(", ")}`.slice(0, 200),
          actionKind: null,
          result: "ok",
        });
      }
      return yield* ler;
    },
  );

  const regraPara: JocaRegras["Service"]["regraPara"] = (tipo) =>
    Effect.sync(() => regraEfetiva(regras, tipo));

  return JocaRegras.of({
    ler,
    atualizar,
    decidir,
    pedirAoDono,
    observar,
    decidirPedido,
    expirarPedido,
    regraPara,
    varrer,
  });
});

export const layer = Layer.effect(JocaRegras, make);
