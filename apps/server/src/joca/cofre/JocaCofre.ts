// JOCA: COFRE-SRV — o cofre no servidor. Só a máquina do cofre (`maquina.json` com `host: null`)
// abre `cofre.bin`; as outras pedem pela ligação (pares.ts) e nunca tocam no ficheiro. Palavras-passe
// só saem por `executar` (canal da app de computador ou ligação selada); os cartões nunca saem.
import {
  EnvironmentId,
  type JocaApproverEnrollmentView,
  type JocaCofreDesktopPedido,
  type JocaCofreDesktopResposta,
  type JocaNotice,
  type JocaVaultCard,
  JocaVaultError,
  type JocaVaultImportComparison,
  type JocaVaultImportPlan,
  type JocaVaultImportResult,
  type JocaVaultImportSource,
  type JocaVaultItemRevealed,
  type JocaVaultItemsList,
  type JocaVaultStatus,
  type JocaVaultVersionsList,
  type P256PublicJwk,
  type PeerLinkError,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Synchronous ids for the pure password rules.
import * as NodeCrypto from "node:crypto";

import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { JocaRegisto } from "../assistente/reg/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { linguaDaPessoa } from "../gasto/frases.ts";
import { desafio, novoNonce, verificarAssinatura } from "./aprovacao.ts";
import { ficheiroDaMemoria } from "../copias/formato.ts";
import { faltaReiniciar, recusaAteReiniciar } from "../copias/pendente.ts";
import { fazerRecebidas } from "../copias/recebidas.ts";
import { ErroDeCopia, type SeccaoDeCopia } from "../copias/seccoes.ts";
import {
  cofreDoTexto,
  cofreOcupado,
  criarChavePropria,
  escolherChave,
  gravarCofre,
  gravarCasa,
  gravarMaquina,
  copiarCofreParaLado,
  largarCofreDaqui,
  type LeituraDoCofre,
  lerCofre,
  lerEscolhaDaCasa,
  lerEscolhaDaMaquina,
  lerIdentidade,
  lerPostoDeLado,
  nomesPostosDeLado,
  prepararCofre,
  textoDoCofre,
} from "./armazem.ts";
import {
  digitosCandidatos,
  hashDoNumero,
  MAX_CARTOES,
  resumoDoCartao,
  validarCartao,
} from "./cartoes.ts";
import { semChave } from "./chaves.ts";
import {
  type FicheiroLido,
  lerFicheiro,
  MAX_FICHEIRO,
  separarRepetidas,
} from "./importar/ficheiro.ts";
import { entradasDoCofre, juntarEntradas } from "./importar/juntar.ts";
import { reporVersao, versoesDe, verVersao } from "./versoes.ts";
import { abrirCom, novaChaveDePares, publicaDe } from "./cifra.ts";
import {
  apagarItem,
  escolherItem,
  guardarItem,
  type ItemParaPreencher,
  mostrarItem,
  vistaDoItem,
} from "./itens.ts";
import {
  apagarEntrada,
  editarEntrada,
  escolherParaPreencher,
  esquecerNunca,
  guardarCredencial,
  juntarImportadas,
  type Logins,
  marcarNunca,
  marcarUsada,
  ofertaPara,
  origemPreenchivel,
  semPassword,
} from "./logins.ts";
import {
  type AvisoDeMudanca,
  type CasaDoCofre,
  type CopiaDoCofre,
  fazerDestino,
  fazerOrigem,
  temConteudo,
} from "./mudanca.ts";
import { copiaDe, fazerGemeas } from "./gemeas.ts";
import { fazerClienteDoCofre } from "./pares.ts";
import { fazerVerificador, type Identidade } from "./pedidos.ts";
import { fazerProvas } from "./provas.ts";
import {
  chaveDaMaquina,
  embrulhar,
  entropiaDaFrase,
  novaFrase,
  palavrasEscritas,
  posicoesAConfirmar,
} from "./recuperacao/frase.ts";
import { listaPorAvisar } from "./navegador/guarda.ts";
import { entradasDe, fazerTrocas } from "./trocas.ts";
import {
  type AprovadorConhecido,
  type CartaoGuardado,
  type CofreDaqui,
  type CofreGuardado,
  type EstadoDoCofre,
  type ItemGuardado,
  JOCA_COFRE_DIR,
  JOCA_INSCRICAO_EXPIRA_MS,
  JocaCofre,
  type LoginParaPreencher,
  mesmoCofre,
} from "./tipos.ts";

const avisoDeMudanca = (aviso: AvisoDeMudanca, maquina: string) => {
  switch (aviso.tipo) {
    case "postos-de-lado":
      return {
        title: "Ficou nesta máquina uma versão anterior do cofre",
        body: "O cofre mudou de casa. A versão que uma reposição tinha substituído não foi com ele nem se apagou: continua cifrada nesta máquina. Podes trazer de volta o que falta em Definições, no Cofre.",
      };
    case "outro-cofre":
      return {
        title: "Ficou nesta máquina um cofre que não foi apagado",
        body: "Uma mudança antiga ia apagar o cofre desta máquina, mas o que cá estava não era o que saiu nessa mudança. Não se apagou nada: ficou cifrado nesta máquina, e podes trazer de volta o que falta em Definições, no Cofre.",
      };
    case "duas-copias":
      return aviso.em === null
        ? {
            title: "Há duas cópias do cofre, e a mais recente é a desta máquina",
            body: "Outra máquina voltou a abrir uma versão antiga deste cofre, porque uma mudança ficou sem resposta. Continua a usar o desta máquina. O que guardares na outra não aparece aqui.",
          }
        : {
            title: "O cofre desta máquina é uma cópia antiga",
            body: aviso.em.seguiu
              ? `Uma mudança ficou sem resposta e o cofre desta máquina voltou a abrir. A versão mais recente já passou por «${maquina}» e seguiu para outra máquina. Usa essa.`
              : `Uma mudança ficou sem resposta e o cofre desta máquina voltou a abrir. A versão mais recente está em «${maquina}». Usa essa.`,
          };
  }
};

const MAX_INSCRICOES = 20;
type JocaVaultImportReady = Extract<JocaVaultImportPlan, { readonly status: "ready" }>;
const entradasEmJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const ESTE_COMPUTADOR = "Este computador";

// One per process, like the vault file: the JOCA payment tool reads it per request (EnabledWhen).
let pagamentosAquiAgora = false;
/** This machine keeps the vault and it opens: `joca_pay` exists here. */
export const pagamentosAqui = (): boolean => pagamentosAquiAgora;

const ESTADOS: Record<EstadoDoCofre, JocaVaultStatus["state"]> = {
  aberto: "open",
  "sem-chave": "noKey",
  ilegivel: "unreadable",
  remoto: "remote",
  "remoto-indisponivel": "remoteUnavailable",
};

const erro = (reason: JocaVaultError["reason"], detail: string) =>
  new JocaVaultError({ reason, detail });

const SEM_CHAVE_DE_API: Record<
  Extract<ItemParaPreencher, { ok: false }>["reason"],
  readonly [JocaVaultError["reason"], string]
> = {
  unavailable: ["unavailable", "The vault is not available right now."],
  noItem: ["not-found", "The vault has no API key with that name."],
  siteNotAllowed: ["invalid", "The owner did not allow this key on that address."],
  ambiguous: ["conflict", "Two API keys have that name. Rename one of them."],
  noField: ["not-found", "The vault has no API key with that name."],
};

const MOTIVOS: Record<JocaVaultError["reason"], JocaCofreDesktopResposta & { ok: false }> = {
  unavailable: { ok: false, motivo: "indisponivel" },
  noKey: { ok: false, motivo: "sem-chave" },
  unreadable: { ok: false, motivo: "ilegivel" },
  remote: { ok: false, motivo: "remoto" },
  "not-found": { ok: false, motivo: "nao-encontrada" },
  invalid: { ok: false, motivo: "invalida" },
  conflict: { ok: false, motivo: "duplicada" },
  expired: { ok: false, motivo: "indisponivel" },
  biometric: { ok: false, motivo: "indisponivel" },
  io: { ok: false, motivo: "gravacao" },
};

const RAZOES: Record<
  Extract<JocaCofreDesktopResposta, { ok: false }>["motivo"],
  JocaVaultError["reason"]
> = {
  indisponivel: "unavailable",
  "sem-chave": "noKey",
  ilegivel: "unreadable",
  remoto: "unavailable",
  "nao-encontrada": "not-found",
  invalida: "invalid",
  duplicada: "conflict",
  gravacao: "io",
};

const NOME_DO_TIPO: Record<ItemGuardado["kind"], string> = {
  totp: "o código de dois passos",
  pin: "o PIN",
  apiKey: "a chave de API",
  personal: "os dados pessoais",
};

const LEMBRAR_MS = 10 * 60 * 1000;
const RECUPERACAO_EXPIRA_MS = 15 * 60 * 1000;
const TENTATIVAS = 5;

interface Inscricao {
  readonly id: string;
  readonly deviceId: string;
  readonly label: string;
  readonly platform: "android" | "ios";
  readonly publicKeyJwk: P256PublicJwk;
  readonly nonce: string;
  readonly expiraEm: number;
  readonly noticeId: string | null;
  readonly estado: "open" | "approved" | "declined" | "expired";
}

const VAZIO: Logins = { logins: [], nunca: [] };

type Precisa = FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom;

const vistaDoCartao = (cartao: CartaoGuardado): JocaVaultCard => ({
  id: cartao.id,
  label: cartao.label,
  brand: cartao.brand,
  last4: cartao.last4,
  expMonth: cartao.expMonth,
  expYear: cartao.expYear,
  createdAt: cartao.createdAt,
  updatedAt: cartao.updatedAt,
});

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const contexto = yield* Effect.context<Precisa>();
  const comContexto = <A, E>(effect: Effect.Effect<A, E, Precisa>) =>
    Effect.provideContext(effect, contexto);
  const random = yield* SecureRandom.SecureRandom;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const registo = yield* JocaRegisto;
  const links = yield* Effect.serviceOption(PeerLinks.PeerLinks);
  const peer = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
  const pasta = path.join(config.stateDir, JOCA_COFRE_DIR);
  let chave = yield* comContexto(
    escolherChave(
      pasta,
      config.jocaCofre === undefined ? undefined : Redacted.value(config.jocaCofre.chave),
    ),
  );
  const computador = config.jocaCofre?.aprovador;
  let identidadeLida: Identidade | null = null;
  const identidade = Effect.suspend(() =>
    identidadeLida === null
      ? comContexto(lerIdentidade(pasta, chave)).pipe(
          Effect.tap((lida) => Effect.sync(() => void (identidadeLida = lida))),
        )
      : Effect.succeed(identidadeLida),
  );
  const impressao = identidade.pipe(Effect.map((minha) => minha.impressao));
  const verificador = fazerVerificador();
  const cliente = Option.isSome(peer) ? fazerClienteDoCofre(peer.value, identidade) : undefined;
  const cadeado = yield* Semaphore.make(1);
  const ambiente = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const definicoes = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const lingua = Option.isNone(definicoes)
    ? Effect.succeed("en" as const)
    : definicoes.value.getSettings.pipe(
        Effect.map(linguaDaPessoa),
        Effect.orElseSucceed(() => "en" as const),
      );
  const novoId = random.uuidV4().pipe(Effect.orDie);
  const agoraIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  // JOCA: JOCA-CHEFE — `escolhida`: existe `maquina.json` (passa a true ao escolher).
  const escolha = yield* comContexto(lerEscolhaDaMaquina(pasta));
  let host: EnvironmentId | null = escolha.host;
  let escolhida = escolha.escolhida;
  let leitura: LeituraDoCofre = { _tag: "Vazio" };
  let hashes: ReadonlySet<string> = new Set();
  let remotoFalhou = false;
  let copiaComCofre: CofreDaqui | null = null;
  const inscricoes = new Map<string, Inscricao>();

  const estadoInterno = (): EstadoDoCofre =>
    host !== null
      ? remotoFalhou
        ? "remoto-indisponivel"
        : "remoto"
      : chave === undefined
        ? "sem-chave"
        : leitura._tag === "Ilegivel"
          ? "ilegivel"
          : "aberto";

  const usar = (nova: LeituraDoCofre) => {
    leitura = nova;
    hashes =
      nova._tag === "Aberto"
        ? new Set(nova.cofre.cartoes.map((cartao) => hashDoNumero(cartao.number)))
        : new Set();
    pagamentosAquiAgora = estadoInterno() === "aberto";
  };
  const carregar = Effect.suspend(() =>
    host === null && chave !== undefined
      ? comContexto(lerCofre(pasta, chave))
      : Effect.succeed<LeituraDoCofre>({ _tag: "Vazio" }),
  );
  usar(yield* carregar);

  /** This machine does not keep the vault, and none is on its way out: a file here stayed behind. */
  const semCasa = () => host !== null && origem.atual() === null;

  const cofreAtual = (): CofreGuardado | null =>
    host === null && leitura._tag === "Aberto" ? leitura.cofre : null;

  const recarregar = Effect.gen(function* () {
    ({ host, escolhida } = yield* comContexto(lerEscolhaDaMaquina(pasta)));
    remotoFalhou = false;
    usar(yield* carregar);
  });
  const nomeDeAntes = (environmentId: EnvironmentId): Effect.Effect<string> =>
    trocas.nomeGuardado(environmentId).pipe(
      Effect.orElseSucceed(() => undefined),
      Effect.map((nome) => nome ?? String(environmentId)),
    );
  const nomeDe = (environmentId: EnvironmentId): Effect.Effect<string> =>
    Option.isNone(links)
      ? nomeDeAntes(environmentId)
      : links.value.names.pipe(
          Effect.orElseSucceed(() => []),
          Effect.flatMap((nomes) => {
            const ligada = nomes.find((nome) => nome.environmentId === environmentId)?.label;
            return ligada === undefined ? nomeDeAntes(environmentId) : Effect.succeed(ligada);
          }),
        );

  const casa: CasaDoCofre = {
    pasta,
    comCadeado: (effect) => cadeado.withPermits(1)(effect),
    host: () => host,
    cofre: cofreAtual,
    chave: () => chave,
    usarChave: (nova) => void (chave = nova),
    ocupada: Effect.suspend(() => cofreOcupado(pasta, chave, temConteudo)),
    recarregar,
    avisar: Effect.fn("JocaCofre.avisarDaMudanca")(
      function* (aviso) {
        const em = aviso.tipo === "duas-copias" ? aviso.em : null;
        const texto = avisoDeMudanca(aviso, em === null ? "" : yield* nomeDe(em.maquina));
        yield* avisos.criar({
          kind: "needsYou",
          ...texto,
          urgent: aviso.tipo !== "postos-de-lado",
          source: { type: "system" },
        });
      },
      Effect.catch((error) =>
        Effect.logWarning("JOCA could not give a notice about the vault's move", {
          detail: error.detail,
        }),
      ),
    ),
    esteComputador: Effect.gen(function* () {
      if (computador === undefined) return null;
      const label = Option.isNone(ambiente)
        ? "Computador"
        : (yield* ambiente.value.getDescriptor).label;
      return {
        id: computador.id,
        label,
        platform: "desktop",
        publicKeyJwk: computador.publicKeyJwk,
        createdAt: yield* agoraIso,
      };
    }),
    estaMaquina: Option.isNone(ambiente)
      ? Effect.succeed(null)
      : ambiente.value.getDescriptor.pipe(
          Effect.map(({ environmentId, label }) => ({ maquina: environmentId, nome: label })),
        ),
  };
  const enviarMudanca = cliente?.enviarMudanca ?? (() => Effect.succeed(null));
  const origem = fazerOrigem(casa, enviarMudanca);
  const destino = fazerDestino(
    casa,
    (casaDoCofre, id, cofreId) =>
      cliente === undefined || Option.isNone(ambiente)
        ? Effect.succeed(null)
        : ambiente.value.getEnvironmentId.pipe(
            Effect.flatMap((este) => cliente.confirmarMudanca(este)(casaDoCofre, id, cofreId)),
          ),
    origem.arrumada,
  );
  // Before anyone reads the vault: a restart may have cut a move or an arrival half way.
  const mudancaIlegivel = yield* comContexto(
    origem.arrancar.pipe(Effect.andThen(destino.varrer), Effect.as(false)),
  ).pipe(
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not settle a vault move", { detail: error.detail }).pipe(
        Effect.as(true),
      ),
    ),
  );

  const aDescansar = () =>
    origem.atual() === null && !destino.aMeio() && !mudancaIlegivel ? cofreAtual() : null;
  const avisarSobre = (
    chave: string,
    texto: { readonly title: string; readonly body: string },
  ): Effect.Effect<void> =>
    avisos
      .criar({ kind: "needsYou", ...texto, urgent: true, source: { type: "system" }, chave })
      .pipe(
        Effect.asVoid,
        Effect.catch((error) =>
          Effect.logWarning("JOCA could not give a notice about the vault", {
            detail: error.detail,
          }),
        ),
      );
  const gemeas = fazerGemeas({
    cofre: () => {
      const cofre = aDescansar();
      return temConteudo(cofre) ? cofre : null;
    },
    enviar: enviarMudanca,
    ligadas: Option.isNone(links)
      ? Effect.succeed([])
      : links.value.names.pipe(
          Effect.map((nomes) => nomes.map(({ environmentId }) => environmentId)),
          Effect.orElseSucceed(() => []),
        ),
    avisar: Effect.fn("JocaCofre.avisarDaGemea")(function* (maquina, la) {
      const cofre = cofreAtual();
      if (cofre === null) return;
      const aqui = copiaDe(cofre);
      const outra = yield* nomeDe(maquina);
      const esta = (yield* casa.estaMaquina)?.nome ?? "esta máquina";
      const recente =
        aqui.mudadoEm === la.mudadoEm
          ? "As duas tiveram a última alteração ao mesmo tempo."
          : `A alteração mais recente está em «${aqui.mudadoEm > la.mudadoEm ? esta : outra}».`;
      yield* avisarSobre(`cofre-gemea:${maquina}`, {
        title: "Há duas máquinas com o mesmo cofre",
        body: `«${esta}», esta máquina: ${aqui.entradas} entradas. «${outra}»: ${la.entradas} entradas. ${recente} O que guardas numa não aparece na outra. Escolhe qual fica em Definições, no Cofre; o que só existir na outra traz-se de volta ali. O Joca Studio não escolhe nem apaga nada sozinho.`,
      });
    }),
    acabou: (maquina) => fecharAviso(`cofre-gemea:${maquina}`, "seen"),
  });

  const exigirLocal = Effect.suspend(() => {
    switch (estadoInterno()) {
      case "remoto":
      case "remoto-indisponivel":
        return Effect.fail(erro("remote", "Manage cards and devices on the vault machine."));
      case "sem-chave":
        return Effect.fail(erro("noKey", "No key: open the desktop app on this machine."));
      case "ilegivel":
        return Effect.fail(
          erro(
            "unreadable",
            "The vault does not open with this machine's key. Nothing was overwritten.",
          ),
        );
      default:
        return Effect.succeed(chave!);
    }
  });

  const novoCofre = Effect.gen(function* () {
    const cofre: CofreGuardado = {
      versao: 1,
      cofreId: yield* novoId,
      criadoEm: yield* agoraIso,
      par: { privadaPkcs8: novaChaveDePares().privadaPkcs8 },
      logins: [],
      nunca: [],
      cartoes: [],
      aprovadores: [],
    };
    return cofre;
  });

  /** The vault here is about to give its place to a restored one, and would take the change with it. */
  const exigirSemReposicao = Effect.suspend(() =>
    faltaReiniciar(config.stateDir)
      ? Effect.flatMap(lingua, (l) => Effect.fail(erro("unavailable", recusaAteReiniciar(l))))
      : Effect.void,
  );

  /** One change, written whole; the first local write creates the empty vault. */
  const alterar = <A>(
    mudar: (
      cofre: CofreGuardado,
    ) => Effect.Effect<{ readonly cofre: CofreGuardado; readonly valor: A }, JocaVaultError>,
  ) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        const chaveLocal = yield* exigirLocal;
        const existia = leitura._tag === "Aberto";
        const base = leitura._tag === "Aberto" ? leitura.cofre : yield* novoCofre;
        const { cofre, valor } = yield* mudar(base);
        if (cofre !== base || !existia) {
          yield* exigirSemReposicao;
          if (origem.atual() !== null || destino.aMeio() || mudancaIlegivel) {
            return yield* erro(
              "conflict",
              "The vault is moving to another machine. Try again soon.",
            );
          }
          yield* comContexto(gravarCofre(pasta, chaveLocal, cofre)).pipe(
            Effect.tapError((error) =>
              error.reason === "unreadable"
                ? Effect.sync(() => usar({ _tag: "Ilegivel" }))
                : Effect.void,
            ),
          );
          usar({ _tag: "Aberto", cofre });
        }
        return valor;
      }),
    );

  const aprovadoresLista = (): ReadonlyArray<AprovadorConhecido & { createdAt: string | null }> => {
    if (host !== null) return [];
    const telemoveis = (cofreAtual()?.aprovadores ?? [])
      .filter((aprovador) => aprovador.id !== computador?.id)
      .map((aprovador) => ({ ...aprovador, createdAt: aprovador.createdAt as string | null }));
    return computador === undefined
      ? telemoveis
      : [
          {
            id: computador.id,
            label: ESTE_COMPUTADOR,
            platform: "desktop" as const,
            publicKeyJwk: computador.publicKeyJwk,
            createdAt: null,
          },
          ...telemoveis,
        ];
  };

  const estado: JocaCofre["Service"]["estado"] = Effect.gen(function* () {
    const interno = estadoInterno();
    const cofre = cofreAtual();
    const mudanca = origem.atual();
    const casa = yield* comContexto(lerEscolhaDaCasa(pasta));
    const minha = interno === "aberto" ? yield* Effect.option(impressao) : Option.none();
    const gemea = gemeas.atual();
    const porMudar = yield* trocas.porFazer.pipe(Effect.orElseSucceed(() => []));
    const vistaDaCopia = ({ entradas, mudadoEm }: CopiaDoCofre) => ({
      entries: entradas,
      changedAt: mudadoEm,
    });
    const status: JocaVaultStatus = {
      state: ESTADOS[interno],
      host: host === null ? null : { environmentId: host, label: yield* nomeDe(host) },
      chosen: escolhida,
      vaultId: cofre?.cofreId ?? null,
      logins: cofre?.logins.length ?? 0,
      cards: cofre?.cartoes.length ?? 0,
      approvers: aprovadoresLista().map(({ id, label, platform, createdAt }) => ({
        id,
        label,
        platform,
        createdAt,
      })),
      payments: interno === "aberto",
      home: {
        host:
          casa.host === null ? null : { environmentId: casa.host, label: yield* nomeDe(casa.host) },
        chosen: casa.escolhida,
      },
      ...(Option.isSome(minha) ? { machineKey: minha.value } : {}),
      items: cofre?.itens?.length ?? 0,
      recovery:
        interno !== "aberto"
          ? null
          : {
              state: cofre?.recuperacao === undefined ? "missing" : "ready",
              confirmedAt: cofre?.recuperacao?.confirmadaEm ?? null,
            },
      move:
        mudanca === null
          ? null
          : {
              id: mudanca.id,
              to: { environmentId: mudanca.para, label: yield* nomeDe(mudanca.para) },
              state: mudanca.estado === "a-enviar" ? "sending" : "confirming",
              startedAt: mudanca.comecouEm,
            },
      ...(gemea === null || cofre === null
        ? {}
        : {
            twin: {
              machine: { environmentId: gemea[0], label: yield* nomeDe(gemea[0]) },
              here: vistaDaCopia(copiaDe(cofre)),
              there: vistaDaCopia(gemea[1]),
            },
          }),
      ...(porMudar.length === 0 ? {} : { toChange: porMudar }),
    };
    return status;
  });

  const anotar = (action: string) =>
    registo.registar({
      origin: { type: "owner" },
      kind: "notice",
      action: action.slice(0, 200),
      actionKind: null,
      result: "ok",
    });

  const exigirLigada = Effect.fn("JocaCofre.exigirLigada")(function* (novo: EnvironmentId | null) {
    if (novo === null) return;
    if (Option.isNone(links)) {
      return yield* erro("unavailable", "This server cannot reach linked environments.");
    }
    const nomes = yield* links.value.names.pipe(
      Effect.mapError(() => erro("io", "Could not read the linked environments.")),
    );
    if (!nomes.some((item) => item.environmentId === novo)) {
      return yield* erro("invalid", "Unknown linked environment.");
    }
  });

  /** An unreachable machine counts as no: its owner may be starting over here. */
  const cofreVivoEm = (alvo: EnvironmentId) =>
    cliente === undefined
      ? Effect.succeed(false)
      : cliente
          .pedirAoCofreRemoto(alvo, { op: "estado" })
          .pipe(
            Effect.map(
              (resposta) =>
                !("mudouPara" in resposta) &&
                resposta.ok &&
                (resposta.valor as { readonly cofreId?: unknown }).cofreId !== null,
            ),
          );

  // While a choice runs this machine does not vouch for its vault: two at once could leave no home.
  let aEscolher = false;

  const definirHost: JocaCofre["Service"]["definirHost"] = Effect.fn("JocaCofre.definirHost")(
    function* (novo) {
      const nome = novo === null ? null : yield* nomeDe(novo);
      yield* cadeado.withPermits(1)(
        Effect.gen(function* () {
          yield* exigirSemReposicao;
          aEscolher = true;
          yield* exigirLigada(novo);
          const daqui = cofreAtual();
          // Only the pointer changes here: a vault with something in it moves whole (`mudar`), unless
          // the owner chose the copy the other machine says, now, that it has open.
          if (novo !== null && daqui !== null && temConteudo(daqui)) {
            const la = aDescansar() === null ? false : yield* gemeas.perguntar(novo, daqui.cofreId);
            if (la === null) {
              return yield* erro("conflict", "That machine cannot answer right now. Try again.");
            }
            if (la === false) {
              return yield* erro("conflict", "Move the vault, so what is in it goes along.");
            }
            // Copy, then the pointer, then the removal: cut anywhere, what was here stays in sight.
            yield* comContexto(
              copiarCofreParaLado(pasta, `cofre.bin.antes-da-mudanca-${yield* novoId}`),
            );
            yield* comContexto(gravarMaquina(pasta, novo));
            // The choice is made: a file that stays behind shows as a copy put aside.
            yield* comContexto(largarCofreDaqui(pasta)).pipe(
              Effect.catch((error) =>
                Effect.logWarning("JOCA left a vault file behind", { detail: error.detail }),
              ),
              Effect.ensuring(recarregar),
            );
            yield* gemeas.esquecer(novo);
            return;
          }
          const eu =
            novo === null || Option.isNone(ambiente)
              ? null
              : yield* ambiente.value.getEnvironmentId;
          if (novo !== null && eu !== null && (yield* gemeas.cruzada(novo, eu))) {
            return yield* erro(
              "conflict",
              "That machine is choosing too, or already uses this one's vault. Check it there.",
            );
          }
          if (novo === null && host !== null && (yield* cofreVivoEm(host))) {
            return yield* erro("conflict", "The vault is on that machine. Move it from there.");
          }
          yield* comContexto(gravarMaquina(pasta, novo));
          yield* recarregar;
        }).pipe(Effect.ensuring(Effect.sync(() => void (aEscolher = false)))),
      );
      yield* anotar(nome === null ? "máquina do cofre: esta" : `máquina do cofre: ${nome}`);
      return yield* estado;
    },
  );

  // JOCA: JOCA-CASA — the vault stays where it is; only `casa.json` changes.
  const definirCasa: JocaCofre["Service"]["definirCasa"] = Effect.fn("JocaCofre.definirCasa")(
    function* (novo) {
      const nome = novo === null ? null : yield* nomeDe(novo);
      yield* exigirLigada(novo);
      yield* comContexto(gravarCasa(pasta, novo));
      yield* anotar(nome === null ? "casa do JOCA: esta" : `casa do JOCA: ${nome}`);
      return yield* estado;
    },
  );

  const respostaDeErro = (error: JocaVaultError): JocaCofreDesktopResposta => MOTIVOS[error.reason];
  const ok = (valor: unknown): JocaCofreDesktopResposta => ({ ok: true, valor });
  const vistaDosLogins = (cofre: Logins) => ({
    entradas: cofre.logins.map(semPassword),
    nunca: [...cofre.nunca],
  });
  const vistaDosItens = (cofre: CofreGuardado | null) =>
    ({ items: (cofre?.itens ?? []).map(vistaDoItem) }) satisfies JocaVaultItemsList;
  const lidos = (): Logins => cofreAtual() ?? VAZIO;
  const origemInvalida = erro("invalid", "Not an http(s) origin.");

  const cofreDaqui: JocaCofre["Service"]["cofreDaqui"] = Effect.suspend(() => {
    const cofre = cofreAtual();
    return cofre === null
      ? Effect.succeed(null)
      : comContexto(destino.chegou).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((chegada) => ({ cofreId: cofre.cofreId, chegada })),
        );
  });

  /** `quem`: the key of the machine that asks, or null for this one. */
  const executarLocal = Effect.fn("JocaCofre.executarLocal")(function* (
    pedido: JocaCofreDesktopPedido,
    quem: string | null,
  ): Effect.fn.Return<JocaCofreDesktopResposta, JocaVaultError> {
    if (pedido.op === "estado") {
      return ok({ estado: estadoInterno(), cofreId: cofreAtual()?.cofreId ?? null });
    }
    yield* exigirLocal;
    const agora = yield* Clock.currentTimeMillis;
    const idNovo = () => NodeCrypto.randomUUID();
    switch (pedido.op) {
      case "listar":
        return ok(vistaDosLogins(lidos()));
      case "oferta":
        return ok({ tipo: ofertaPara(lidos(), pedido) ?? null });
      case "sugerir":
        return ok({
          contas: lidos()
            .logins.filter((entrada) => entrada.origin === pedido.origin)
            .map(({ id, username }) => ({ id, username })),
        });
      case "mostrar": {
        const entrada = lidos().logins.find((candidata) => candidata.id === pedido.id);
        return entrada === undefined ? MOTIVOS["not-found"] : ok({ password: entrada.password });
      }
      case "paraPreencher": {
        if (!origemPreenchivel(pedido.origin)) {
          return ok({ ok: false, reason: "noLogin" } satisfies LoginParaPreencher);
        }
        const escolhida = escolherParaPreencher(
          lidos(),
          pedido.origin,
          pedido.id !== undefined ? { id: pedido.id } : { username: pedido.username },
        );
        if (!escolhida.ok) {
          return ok({
            ok: false,
            reason: escolhida.reason,
            ...(escolhida.usernames === undefined ? {} : { usernames: escolhida.usernames }),
          } satisfies LoginParaPreencher);
        }
        const { entrada } = escolhida;
        yield* alterar((cofre) =>
          Effect.succeed({ cofre: marcarUsada(cofre, entrada.id, agora), valor: undefined }),
        ).pipe(
          Effect.catch((error) =>
            Effect.logWarning("JOCA could not mark a password as used", { reason: error.reason }),
          ),
        );
        return ok({
          ok: true,
          entrada: {
            origin: entrada.origin,
            username: entrada.username,
            password: entrada.password,
          },
        } satisfies LoginParaPreencher);
      }
      case "guardar":
      case "nunca": {
        if (!origemPreenchivel(pedido.origin)) return yield* origemInvalida;
        yield* alterar((cofre) =>
          Effect.succeed({
            cofre:
              pedido.op === "guardar"
                ? guardarCredencial(cofre, pedido, agora, idNovo)
                : marcarNunca(cofre, pedido.origin),
            valor: undefined,
          }),
        );
        return ok({});
      }
      case "esquecerNunca":
      case "editar":
      case "apagar": {
        const cofre = yield* alterar((atual) => {
          const resultado =
            pedido.op === "esquecerNunca"
              ? ({ ok: true, cofre: esquecerNunca(atual, pedido.origin) } as const)
              : pedido.op === "editar"
                ? editarEntrada(atual, pedido.id, pedido, agora)
                : apagarEntrada(atual, pedido.id);
          return resultado.ok
            ? Effect.succeed({ cofre: resultado.cofre, valor: resultado.cofre })
            : Effect.fail(
                resultado.motivo === "duplicada"
                  ? erro("conflict", "That user is already saved for this site.")
                  : erro("not-found", "The entry does not exist."),
              );
        });
        return ok(vistaDosLogins(cofre));
      }
      case "importar": {
        const contagem = yield* alterar((atual) => {
          const junta = juntarImportadas(
            atual,
            pedido.entradas
              .filter((entrada) => origemPreenchivel(entrada.origin))
              .map((entrada) => ({
                origin: entrada.origin,
                username: entrada.username,
                password: entrada.password,
                alteradaEm: entrada.updatedAt ?? entrada.createdAt ?? 0,
              })),
            agora,
            idNovo,
          );
          const cofre = pedido.nunca
            .filter(origemPreenchivel)
            .reduce((acc: CofreGuardado, origem) => marcarNunca(acc, origem), junta.cofre);
          return Effect.succeed({ cofre, valor: junta.contagem });
        });
        return ok(contagem);
      }
      case "compararImportacao":
      case "importarEntradas": {
        const quando = yield* agoraIso;
        const juntar = (cofre: CofreGuardado) =>
          juntarEntradas(
            cofre,
            pedido.entradas.filter(
              (entrada) => entrada.tipo !== "login" || origemPreenchivel(entrada.origin),
            ),
            new Map(
              pedido.op === "importarEntradas"
                ? pedido.escolhas.map(({ key, choice }) => [key, choice])
                : [],
            ),
            agora,
            quando,
            idNovo,
          );
        if (pedido.op === "compararImportacao") {
          const junta = juntar(cofreAtual() ?? (yield* novoCofre));
          return junta.ok ? ok(junta.comparacao) : yield* erro("invalid", junta.detalhe);
        }
        const resultado = yield* alterar((atual) => {
          const junta = juntar(atual);
          if (!junta.ok) return Effect.fail(erro("invalid", junta.detalhe));
          return Effect.succeed({
            cofre: junta.mudou ? junta.cofre : atual,
            valor: junta.resultado,
          });
        });
        yield* anotar(
          `importou para o cofre: ${resultado.added + resultado.both} novas, ${resultado.replaced} trocadas`,
        );
        return ok(resultado);
      }
      case "versoes":
        return ok({ entries: versoesDe(cofreAtual()) });
      case "verVersao": {
        const valor = verVersao(cofreAtual(), pedido.id, pedido.version, agora);
        return valor === null ? MOTIVOS["not-found"] : ok(valor);
      }
      case "reporVersao": {
        const quando = yield* agoraIso;
        const { cofre, nome } = yield* alterar((atual) => {
          const resultado = reporVersao(atual, pedido.id, pedido.version, agora, quando);
          return resultado.ok
            ? Effect.succeed({ cofre: resultado.cofre, valor: resultado })
            : Effect.fail(
                resultado.motivo === "conflict"
                  ? erro("conflict", "That user is already saved for this site.")
                  : erro("not-found", "That version does not exist."),
              );
        });
        yield* anotar(`repôs uma versão antiga de «${nome}» no cofre`);
        return ok({ entries: versoesDe(cofre) });
      }
      case "itens":
        return ok(vistaDosItens(cofreAtual()));
      case "guardarItem":
      case "apagarItem": {
        const quando = yield* agoraIso;
        const emQueLingua = yield* lingua;
        const { cofre, item } = yield* alterar((atual) => {
          const resultado =
            pedido.op === "guardarItem"
              ? guardarItem(atual, pedido.item, quando, idNovo, emQueLingua)
              : apagarItem(atual, pedido.id);
          return resultado.ok
            ? Effect.succeed({ cofre: resultado.cofre, valor: resultado })
            : Effect.fail(erro(resultado.motivo, resultado.detalhe));
        });
        yield* anotar(
          `${pedido.op === "guardarItem" ? "guardou" : "tirou"} ${NOME_DO_TIPO[item.kind]} «${item.label}» no cofre`,
        );
        return ok(vistaDosItens(cofre));
      }
      case "mostrarItem": {
        const item = cofreAtual()?.itens?.find((candidato) => candidato.id === pedido.id);
        return item === undefined ? MOTIVOS["not-found"] : ok(mostrarItem(item, agora));
      }
      case "itemParaPreencher":
        return ok(escolherItem(cofreAtual()?.itens ?? [], pedido, agora));
      case "chaveDeCopia": {
        const recuperacao = cofreAtual()?.recuperacao;
        if (recuperacao === undefined) return ok({ frase: null });
        const minha = yield* impressao;
        // This machine's copies carry the whole vault, cards included: their key never leaves it.
        if (quem === minha) {
          return yield* erro("invalid", "The key of the vault machine's own backups stays there.");
        }
        const chaveDasCopias = Buffer.from(recuperacao.chaveDasCopias, "base64url");
        return ok({
          frase: recuperacao.embrulho,
          chave: Buffer.from(chaveDaMaquina(chaveDasCopias, quem ?? minha)).toString("base64url"),
          // Until the vault's new home has a backup, the old ones are not cleaned away.
          cofreComCopia: mesmoCofre(copiaComCofre, yield* cofreDaqui),
        });
      }
    }
  });

  /** The vault moved: this machine follows it, if it is linked to its new home. */
  const seguirPara = (novo: EnvironmentId) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        yield* exigirLigada(novo);
        yield* comContexto(gravarMaquina(pasta, novo));
        yield* recarregar;
      }),
    );

  const pedirLonge = (
    alvo: EnvironmentId,
    pedido: JocaCofreDesktopPedido,
    seguir: boolean,
  ): Effect.Effect<JocaCofreDesktopResposta> =>
    cliente === undefined
      ? Effect.succeed(MOTIVOS.remote)
      : cliente.pedirAoCofreRemoto(alvo, pedido).pipe(
          Effect.flatMap((resposta) =>
            !("mudouPara" in resposta)
              ? Effect.succeed(resposta)
              : seguir && resposta.mudouPara !== alvo
                ? seguirPara(resposta.mudouPara).pipe(
                    Effect.andThen(pedirLonge(resposta.mudouPara, pedido, false)),
                    Effect.orElseSucceed(() => MOTIVOS.remote),
                  )
                : Effect.succeed(MOTIVOS.remote),
          ),
        );

  const executar: JocaCofre["Service"]["executar"] = (pedido) =>
    Effect.suspend(() => {
      const alvo = host;
      if (alvo === null)
        return executarLocal(pedido, null).pipe(
          Effect.catch((e) => Effect.succeed(respostaDeErro(e))),
        );
      return pedirLonge(alvo, pedido, true).pipe(
        Effect.tap((resposta) =>
          Effect.sync(() => {
            remotoFalhou = !resposta.ok && resposta.motivo === "remoto";
          }),
        ),
      );
    });

  /** The same answer as `executar`, as a failure when it is one. The vault may be elsewhere. */
  const executarOuFalhar = <A>(pedido: JocaCofreDesktopPedido) =>
    Effect.suspend(() =>
      host === null
        ? executarLocal(pedido, null)
        : executar(pedido).pipe(
            Effect.tap((resposta) =>
              resposta.ok
                ? Effect.void
                : Effect.fail(
                    erro(RAZOES[resposta.motivo], "The vault machine did not accept the request."),
                  ),
            ),
          ),
    ).pipe(
      Effect.flatMap((resposta) =>
        resposta.ok
          ? Effect.succeed(resposta.valor as A)
          : Effect.fail(erro(RAZOES[resposta.motivo], "The vault did not accept the request.")),
      ),
    );

  const casaAgora: JocaCofre["Service"]["casa"] = Effect.gen(function* () {
    const alvo = host;
    const resposta = yield* executar({ op: "estado" });
    if (resposta.ok && (resposta.valor as { readonly estado?: unknown }).estado === "aberto") {
      return { estado: "pronta" } as const;
    }
    if (alvo === null) return { estado: "fechada" } as const;
    const nome = yield* nomeDe(alvo);
    const ligada = yield* exigirLigada(alvo).pipe(
      Effect.as(true),
      // A list that cannot be read says nothing about the link.
      Effect.catch((error) => Effect.succeed(error.reason === "io")),
    );
    return { estado: ligada ? "desligada" : "solta", nome } as const;
  });

  const trocas = fazerTrocas({
    pasta,
    chave: () => chave,
    host: () => host,
    cofre: cofreAtual,
    perguntar: Effect.gen(function* () {
      const { entradas: logins } = yield* executarOuFalhar<ReturnType<typeof vistaDosLogins>>({
        op: "listar",
      });
      const { items: itens } = yield* executarOuFalhar<JocaVaultItemsList>({ op: "itens" });
      return entradasDe({ logins, itens, cartoes: [] });
    }).pipe(Effect.orElseSucceed(() => null)),
    nomeDe,
    ligacao: (maquina) => (Option.isNone(links) ? Effect.succeedNone : links.value.get(maquina)),
    avisar: (maquina, nome, quantas) =>
      avisarSobre(`cofre-trocas:${maquina}`, {
        title: `Muda as palavras-passe que estavam em «${nome.slice(0, 60)}»`,
        body:
          quantas === null
            ? `Retiraste o acesso a «${nome}», onde vivia o cofre. Não foi possível saber o que lá estava, porque já não responde. Muda as palavras-passe e os cartões que guardaste no cofre.`
            : `Retiraste o acesso a «${nome}», onde o cofre viveu. ${quantas === 1 ? "Há 1 entrada" : `Há ${quantas} entradas`} por mudar. A lista está em Definições, no Cofre, e fica lá até a acabares.`,
      }),
    acabou: (maquina) => fecharAviso(`cofre-trocas:${maquina}`, "seen"),
    comContexto,
  });
  const semFalhar = <A>(effect: Effect.Effect<A, JocaVaultError | PeerLinkError>) =>
    effect.pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.logWarning("JOCA could not look at the machines the vault was on", {
          reason: error.reason,
        }),
      ),
    );
  let lembradoEm = Number.NEGATIVE_INFINITY;
  const varrerMaquinas: JocaCofre["Service"]["varrerMaquinas"] = Effect.gen(function* () {
    yield* semFalhar(trocas.varrer);
    yield* gemeas.varrer;
    const agora = yield* Clock.currentTimeMillis;
    if (host === null || agora - lembradoEm < LEMBRAR_MS) return;
    lembradoEm = agora;
    yield* semFalhar(trocas.lembrar);
  });
  const acessoRetirado: JocaCofre["Service"]["acessoRetirado"] = Effect.fn(
    "JocaCofre.acessoRetirado",
  )(function* (nomes) {
    yield* semFalhar(nomes.length === 0 ? trocas.varrer : trocas.semAcesso(nomes));
  });
  const marcarTroca: JocaCofre["Service"]["marcarTroca"] = Effect.fn("JocaCofre.marcarTroca")(
    function* (input) {
      if (!(yield* trocas.marcar(input.id, input.done))) {
        return yield* erro("not-found", "That entry is no longer in the list.");
      }
      return yield* estado;
    },
  );

  const procurar = (id: string) =>
    exigirLocal.pipe(
      Effect.flatMap(() => {
        const cartao = cofreAtual()?.cartoes.find((candidato) => candidato.id === id);
        return cartao === undefined
          ? Effect.fail(erro("not-found", "Unknown card."))
          : Effect.succeed(cartao);
      }),
    );

  const cartoes: JocaCofre["Service"]["cartoes"] = exigirLocal.pipe(
    Effect.map(() => (cofreAtual()?.cartoes ?? []).map(vistaDoCartao)),
  );

  const juntarCartao: JocaCofre["Service"]["juntarCartao"] = Effect.fn("JocaCofre.juntarCartao")(
    function* (input) {
      yield* exigirLocal;
      const agora = yield* DateTime.now;
      const validado = validarCartao(input, DateTime.toDateUtc(agora));
      if (!validado.ok) return yield* erro("invalid", validado.motivo);
      const id = yield* novoId;
      const quando = DateTime.formatIso(agora);
      const novo: CartaoGuardado = {
        id,
        ...validado.cartao,
        rev: 1,
        createdAt: quando,
        updatedAt: quando,
      };
      yield* alterar((cofre) =>
        cofre.cartoes.length >= MAX_CARTOES
          ? Effect.fail(erro("invalid", "Too many saved cards."))
          : Effect.succeed({ cofre: { ...cofre, cartoes: [...cofre.cartoes, novo] }, valor: novo }),
      );
      yield* anotar(`guardou o cartão ${resumoDoCartao(novo)}`);
      return vistaDoCartao(novo);
    },
  );

  const mudarCartao: JocaCofre["Service"]["mudarCartao"] = Effect.fn("JocaCofre.mudarCartao")(
    function* (input) {
      const agora = yield* DateTime.now;
      const mudado = yield* alterar((cofre) => {
        const atual = cofre.cartoes.find((cartao) => cartao.id === input.id);
        if (atual === undefined) return Effect.fail(erro("not-found", "Unknown card."));
        const validado = validarCartao(
          {
            label: input.label ?? atual.label,
            holder: input.holder ?? atual.holder,
            number: input.number ?? atual.number,
            expMonth: input.expMonth ?? String(atual.expMonth),
            expYear: input.expYear ?? String(atual.expYear),
            cvc: input.cvc ?? atual.cvc,
          },
          DateTime.toDateUtc(agora),
        );
        if (!validado.ok) return Effect.fail(erro("invalid", validado.motivo));
        const novo: CartaoGuardado = {
          ...atual,
          ...validado.cartao,
          rev: atual.rev + 1,
          updatedAt: DateTime.formatIso(agora),
        };
        return Effect.succeed({
          cofre: {
            ...cofre,
            cartoes: cofre.cartoes.map((cartao) => (cartao.id === novo.id ? novo : cartao)),
          },
          valor: novo,
        });
      });
      yield* anotar(`mudou o cartão ${resumoDoCartao(mudado)}`);
      return vistaDoCartao(mudado);
    },
  );

  const tirarCartao: JocaCofre["Service"]["tirarCartao"] = Effect.fn("JocaCofre.tirarCartao")(
    function* (input) {
      const tirado = yield* alterar((cofre) => {
        const atual = cofre.cartoes.find((cartao) => cartao.id === input.id);
        return atual === undefined
          ? Effect.fail(erro("not-found", "Unknown card."))
          : Effect.succeed({
              cofre: { ...cofre, cartoes: cofre.cartoes.filter((cartao) => cartao !== atual) },
              valor: atual,
            });
      });
      yield* anotar(`tirou o cartão ${resumoDoCartao(tirado)}`);
    },
  );

  const cartaoParaEntrar: JocaCofre["Service"]["cartaoParaEntrar"] = (id, rev) =>
    procurar(id).pipe(
      Effect.filterOrFail(
        (cartao) => cartao.rev === rev,
        () => erro("conflict", "The card changed after the request."),
      ),
    );

  const aprovadores: JocaCofre["Service"]["aprovadores"] = Effect.sync(() =>
    aprovadoresLista().map(({ createdAt: _createdAt, ...aprovador }) => aprovador),
  );

  const desafioDe = (inscricao: Inscricao) =>
    desafio({
      tipo: "aparelho",
      id: inscricao.id,
      resumo: `telemóvel «${inscricao.label}»`,
      nonce: inscricao.nonce,
    });

  const fecharAviso = (noticeId: string | null, status: JocaNotice["status"]) =>
    noticeId === null
      ? Effect.void
      : avisos
          .atualizar(noticeId, (aviso) => ({ ...aviso, status }))
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("JOCA could not close a vault notice", { detail: error.detail }),
            ),
          );

  const inscrever: JocaCofre["Service"]["inscrever"] = Effect.fn("JocaCofre.inscrever")(
    function* (input) {
      yield* exigirLocal;
      const agora = yield* Clock.currentTimeMillis;
      const abertas = [...inscricoes.values()].filter(
        (inscricao) => inscricao.estado === "open" && inscricao.expiraEm > agora,
      );
      if (abertas.length >= MAX_INSCRICOES) {
        return yield* erro("invalid", "Too many devices waiting for authorisation.");
      }
      const id = yield* novoId;
      const deviceId = yield* novoId;
      const expiraEm = agora + JOCA_INSCRICAO_EXPIRA_MS;
      const expiresAt = DateTime.formatIso(DateTime.makeUnsafe(expiraEm));
      const aviso = yield* avisos
        .criar({
          kind: "needsYou",
          title: `Autorizar «${input.label}» a aprovar pagamentos?`,
          body: `O telemóvel «${input.label}» pediu para aprovar pagamentos do assistente. Autoriza aqui, com a biometria deste computador.`,
          urgent: true,
          source: { type: "payment" },
          action: { type: "approver", enrollmentId: id },
          expiresAt,
        })
        .pipe(
          Effect.map((criado) => criado.id),
          Effect.catch((error) =>
            Effect.logWarning("JOCA could not create a device notice", {
              detail: error.detail,
            }).pipe(Effect.as(null)),
          ),
        );
      inscricoes.set(id, {
        id,
        deviceId,
        label: input.label,
        platform: input.platform,
        publicKeyJwk: input.publicKeyJwk,
        nonce: novoNonce(),
        expiraEm,
        noticeId: aviso,
        estado: "open",
      });
      return { enrollmentId: id, deviceId, expiresAt };
    },
  );

  const vistaDaInscricao = (inscricao: Inscricao, agora: number): JocaApproverEnrollmentView => {
    const estadoAgora =
      inscricao.estado === "open" && inscricao.expiraEm <= agora ? "expired" : inscricao.estado;
    return {
      enrollmentId: inscricao.id,
      label: inscricao.label,
      platform: inscricao.platform,
      state: estadoAgora,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(inscricao.expiraEm)),
      challenge: estadoAgora === "open" ? desafioDe(inscricao) : null,
    };
  };

  const lerInscricao: JocaCofre["Service"]["lerInscricao"] = Effect.fn("JocaCofre.lerInscricao")(
    function* (enrollmentId) {
      const inscricao = inscricoes.get(enrollmentId);
      if (inscricao === undefined) return yield* erro("not-found", "Unknown device request.");
      return vistaDaInscricao(inscricao, yield* Clock.currentTimeMillis);
    },
  );

  const decidirInscricao: JocaCofre["Service"]["decidirInscricao"] = Effect.fn(
    "JocaCofre.decidirInscricao",
  )(function* (input) {
    const inscricao = inscricoes.get(input.enrollmentId);
    if (inscricao === undefined) return yield* erro("not-found", "Unknown device request.");
    if (inscricao.estado !== "open") {
      return yield* erro("conflict", "This device request was already decided.");
    }
    const agora = yield* Clock.currentTimeMillis;
    if (inscricao.expiraEm <= agora) {
      inscricoes.set(inscricao.id, { ...inscricao, estado: "expired" });
      yield* fecharAviso(inscricao.noticeId, "expired");
      return yield* erro("expired", "This device request expired.");
    }
    if (input.decision === "decline") {
      inscricoes.set(inscricao.id, { ...inscricao, estado: "declined" });
      yield* fecharAviso(inscricao.noticeId, "declined");
      yield* anotar(`recusou o telemóvel «${inscricao.label}» como aprovador`);
      return yield* estado;
    }
    const prova = input.proof;
    // This computer, or the one the vault moved from: a server has no desktop app of its own.
    const autorizador = aprovadoresLista().find(
      (aprovador) => aprovador.platform === "desktop" && aprovador.id === prova?.deviceId,
    );
    if (
      prova === undefined ||
      autorizador === undefined ||
      !verificarAssinatura(autorizador.publicKeyJwk, desafioDe(inscricao), prova.signature)
    ) {
      return yield* erro(
        "biometric",
        "Authorise phones from this computer's desktop app, with biometrics.",
      );
    }
    inscricoes.set(inscricao.id, { ...inscricao, estado: "approved" });
    const createdAt = DateTime.formatIso(DateTime.makeUnsafe(agora));
    yield* alterar((cofre) =>
      Effect.succeed({
        cofre: {
          ...cofre,
          aprovadores: [
            ...cofre.aprovadores.filter((aprovador) => aprovador.id !== inscricao.deviceId),
            {
              id: inscricao.deviceId,
              label: inscricao.label,
              platform: inscricao.platform,
              publicKeyJwk: inscricao.publicKeyJwk,
              createdAt,
            },
          ],
        },
        valor: undefined,
      }),
    );
    yield* fecharAviso(inscricao.noticeId, "approved");
    yield* anotar(`autorizou o telemóvel «${inscricao.label}» a aprovar pagamentos`);
    return yield* estado;
  });

  const tirarAprovador: JocaCofre["Service"]["tirarAprovador"] = Effect.fn(
    "JocaCofre.tirarAprovador",
  )(function* (id) {
    if (computador !== undefined && id === computador.id) {
      return yield* erro("invalid", "This computer's key comes from its desktop app.");
    }
    const tirado = yield* alterar((cofre) => {
      const atual = cofre.aprovadores.find((aprovador) => aprovador.id === id);
      return atual === undefined
        ? Effect.fail(erro("not-found", "Unknown device."))
        : Effect.succeed({
            cofre: {
              ...cofre,
              aprovadores: cofre.aprovadores.filter((aprovador) => aprovador !== atual),
            },
            valor: atual,
          });
    });
    yield* anotar(`tirou o telemóvel «${tirado.label}» dos aprovadores`);
    return yield* estado;
  });

  const varrerInscricoes: JocaCofre["Service"]["varrerInscricoes"] = Effect.gen(function* () {
    const agora = yield* Clock.currentTimeMillis;
    for (const inscricao of Array.from(inscricoes.values())) {
      if (inscricao.estado === "open" && inscricao.expiraEm <= agora) {
        inscricoes.set(inscricao.id, { ...inscricao, estado: "expired" });
        yield* fecharAviso(inscricao.noticeId, "expired");
      } else if (inscricao.estado !== "open" && inscricao.expiraEm + 3_600_000 <= agora) {
        inscricoes.delete(inscricao.id);
      }
    }
  });

  const contemCartaoGuardado = (texto: string): boolean => {
    if (hashes.size === 0) return false;
    return digitosCandidatos(texto).some((digitos) => hashes.has(hashDoNumero(digitos)));
  };

  const revDoCartao = (id: string) => procurar(id).pipe(Effect.map((cartao) => cartao.rev));

  /** The vault's pair public key; creates the empty vault on first use. */
  const chavePublicaDePares = alterar((cofre) =>
    Effect.succeed({ cofre, valor: publicaDe(cofre.par.privadaPkcs8) }),
  );

  const cumprimentar: JocaCofre["Service"]["cumprimentar"] = Effect.fn("JocaCofre.cumprimentar")(
    function* (comCofre) {
      const ola = { session: verificador.sessao, now: yield* Clock.currentTimeMillis };
      if (!comCofre) return ola;
      if (host !== null) return { ...ola, movedTo: host };
      const publicKey = yield* chavePublicaDePares;
      return { ...ola, publicKey, vaultId: cofreAtual()!.cofreId };
    },
  );

  const abrirPedido: JocaCofre["Service"]["abrirPedido"] = (pedido, este) =>
    Clock.currentTimeMillis.pipe(
      Effect.map((agora) => {
        const cofre = cofreAtual();
        let assinado: string;
        if ("signed" in pedido) assinado = pedido.signed;
        else {
          if (cofre === null) return "renovar";
          try {
            assinado = abrirCom(cofre.par.privadaPkcs8, pedido.envelope);
          } catch {
            // Sealed for an earlier vault.
            return "renovar";
          }
        }
        const aberto = verificador.verificar(assinado, este, agora);
        if (typeof aberto === "string") return aberto;
        // Each kind has its own way in: in clear, a vault request would show what it carries.
        if ((aberto.tipo === "cofre") !== "envelope" in pedido) return "recusado";
        return aberto.tipo === "cofre" && aberto.cofreId !== cofre?.cofreId ? "renovar" : aberto;
      }),
    );

  const executarDeFora: JocaCofre["Service"]["executarDeFora"] = (pedido, quem) =>
    executarLocal(pedido, quem).pipe(
      Effect.catch((error) =>
        pedido.op === "chaveDeCopia" ? Effect.fail(error) : Effect.succeed(respostaDeErro(error)),
      ),
    );

  const provas = fazerProvas(() =>
    // On another machine's vault, only this computer is known here.
    host === null
      ? aprovadoresLista()
      : computador === undefined
        ? []
        : [
            {
              id: computador.id,
              label: ESTE_COMPUTADOR,
              platform: "desktop",
              publicKeyJwk: computador.publicKeyJwk,
            },
          ],
  );

  const pedirProva: JocaCofre["Service"]["pedirProva"] = Effect.fn("JocaCofre.pedirProvaDoDono")(
    function* ({ action, target }) {
      let resumo: string;
      switch (action) {
        case "reveal": {
          const { items } = yield* executarOuFalhar<JocaVaultItemsList>({ op: "itens" });
          const item = items.find((candidato) => candidato.id === target);
          if (item !== undefined) {
            resumo = `ver ${NOME_DO_TIPO[item.kind]} «${item.label}»`;
            break;
          }
          // A saved password is only shown here by one of its old versions.
          const { entries } = yield* executarOuFalhar<JocaVaultVersionsList>({ op: "versoes" });
          const login = entries.find((entrada) => entrada.id === target);
          if (login === undefined) return yield* erro("not-found", "The item does not exist.");
          resumo = `ver uma palavra-passe antiga de ${login.site}`;
          break;
        }
        case "recovery":
          resumo = "criar a frase de recuperação do cofre";
          break;
        case "move":
          resumo = `mudar o cofre para «${yield* nomeDe(EnvironmentId.make(target))}»`;
          break;
        case "moveCancel":
          resumo = "parar a mudança do cofre";
          break;
        case "restore":
          resumo = "repor uma cópia e substituir o que está neste computador";
          break;
      }
      return yield* provas.pedir({ acao: action, alvo: target, resumo });
    },
  );

  // In memory only, and gone once confirmed: the phrase is never written anywhere.
  let porConfirmar: {
    readonly id: string;
    readonly palavras: ReadonlyArray<string>;
    readonly posicoes: ReadonlyArray<number>;
    readonly expiraEm: number;
    tentativas: number;
  } | null = null;

  const comecarRecuperacao: JocaCofre["Service"]["comecarRecuperacao"] = Effect.fn(
    "JocaCofre.comecarRecuperacao",
  )(function* (input) {
    yield* exigirLocal;
    yield* provas.exigir(input.proof, "recovery", "");
    const id = yield* novoId;
    const palavras = novaFrase(input.language);
    const posicoes = posicoesAConfirmar();
    const expiraEm = (yield* Clock.currentTimeMillis) + RECUPERACAO_EXPIRA_MS;
    porConfirmar = { id, palavras, posicoes, expiraEm, tentativas: 0 };
    return {
      requestId: id,
      words: palavras,
      confirm: posicoes,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiraEm)),
    };
  });

  const confirmarRecuperacao: JocaCofre["Service"]["confirmarRecuperacao"] = Effect.fn(
    "JocaCofre.confirmarRecuperacao",
  )(function* (input) {
    const pedido = porConfirmar;
    const agora = yield* Clock.currentTimeMillis;
    if (pedido === null || pedido.id !== input.requestId || pedido.expiraEm <= agora) {
      if (pedido !== null && pedido.expiraEm <= agora) porConfirmar = null;
      return yield* erro("expired", "That phrase is no longer waiting. Create a new one.");
    }
    const certas = pedido.posicoes.every(
      (posicao, i) =>
        palavrasEscritas(input.words[i] ?? "").join(" ") ===
        palavrasEscritas(pedido.palavras[posicao - 1]!).join(" "),
    );
    if (!certas) {
      pedido.tentativas += 1;
      if (pedido.tentativas >= TENTATIVAS) porConfirmar = null;
      return yield* erro("invalid", "Those are not the words at those positions.");
    }
    // A new key each time: copies made from now on do not open with an earlier phrase.
    const chaveDasCopias = NodeCrypto.randomBytes(32);
    const embrulho = yield* Effect.promise(() =>
      embrulhar(entropiaDaFrase(pedido.palavras.join(" "))!, chaveDasCopias),
    );
    const confirmadaEm = yield* agoraIso;
    yield* alterar((cofre) =>
      Effect.succeed({
        cofre: {
          ...cofre,
          recuperacao: {
            chaveDasCopias: chaveDasCopias.toString("base64url"),
            embrulho,
            confirmadaEm,
          },
        },
        valor: undefined,
      }),
    );
    porConfirmar = null;
    yield* anotar("criou a frase de recuperação do cofre");
    return yield* estado;
  });

  const mudar: JocaCofre["Service"]["mudar"] = Effect.fn("JocaCofre.mudar")(function* (input) {
    // A retry after the answer was lost: it already lives there.
    if (host === input.destinationId) return yield* estado;
    yield* exigirSemReposicao;
    yield* exigirLocal;
    yield* exigirLigada(input.destinationId);
    yield* provas.exigir(input.proof, "move", input.destinationId);
    const nome = yield* nomeDe(input.destinationId);
    const fim = yield* comContexto(
      origem.mudar({
        para: input.destinationId,
        cofreId: input.expectedVaultId,
        id: input.moveId,
      }),
    );
    yield* anotar(
      fim === "mudou"
        ? `mudou o cofre para «${nome}»`
        : `a mudança do cofre para «${nome}» está por confirmar`,
    );
    return yield* estado;
  }, Effect.uninterruptible);

  const esperarMudanca: JocaCofre["Service"]["esperarMudanca"] = (input) =>
    destino.esperar(input).pipe(
      Effect.map((expira) => ({
        expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expira)),
      })),
    );

  const receberMudanca: JocaCofre["Service"]["receberMudanca"] = (pedido, quem) =>
    pedido.op === "confirmar"
      ? impressao.pipe(Effect.map((minha) => origem.confirmar(pedido, minha)))
      : pedido.op === "quem-tem"
        ? Effect.sync(() => {
            if (aEscolher || (pedido.de !== undefined && host === pedido.de)) {
              return { estado: "ocupada" };
            }
            const cofre = aDescansar();
            return cofre?.cofreId === pedido.cofreId
              ? { estado: "ativa", copia: copiaDe(cofre) }
              : { estado: "cancelada" };
          })
        : exigirSemReposicao.pipe(Effect.andThen(comContexto(destino.responder(pedido, quem))));

  const cancelarMudanca: JocaCofre["Service"]["cancelarMudanca"] = Effect.fn(
    "JocaCofre.cancelarMudanca",
  )(function* (input) {
    if (input.proof !== undefined) {
      yield* provas.exigir(input.proof, "moveCancel", input.moveId);
    }
    yield* comContexto(origem.cancelar(input.moveId, input.proof !== undefined));
    return yield* estado;
  }, Effect.uninterruptible);

  const avisarDaLista = Effect.suspend(() =>
    listaPorAvisar()
      ? avisos.criar({
          kind: "needsYou",
          title: "Os assistentes ficam 24 horas com menos acesso ao browser",
          body: "O Joca Studio não conseguiu ler a lista dos sites onde o cofre escreveu dados teus. Por segurança trata todos os sites como se tivessem dados do cofre: durante 24 horas os assistentes não veem imagens nem texto das páginas e não correm scripts. O cofre está inteiro e não precisas de fazer nada.",
          urgent: false,
          source: { type: "system" },
        })
      : Effect.void,
  ).pipe(
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not give a notice about the list of closed sites", {
        detail: error.detail,
      }),
    ),
  );

  const varrerMudancas = avisarDaLista.pipe(
    Effect.andThen(
      comContexto(origem.continuar.pipe(Effect.andThen(destino.varrer), Effect.uninterruptible)),
    ),
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not settle a vault move", { detail: error.detail }),
    ),
  );

  /** Over the link a request has a ceiling (`pares.ts`): a bigger import runs on the vault's machine. */
  const MAX_PEDIDO_LONGE = 1_200_000;

  /** The file or the copy put aside, read on this machine; the vault may be on another. */
  const lerOrigem = Effect.fn("JocaCofre.lerOrigemDaImportacao")(function* (
    source: JocaVaultImportSource,
  ) {
    let lido: FicheiroLido;
    if (source.kind === "file") {
      // Base64 takes four characters for three bytes.
      lido =
        source.content.length > (MAX_FICHEIRO * 4) / 3 + 4
          ? { ok: false, reason: "tooBig" }
          : lerFicheiro(Buffer.from(source.content, "base64"));
    } else {
      if (chave === undefined) return yield* erro("noKey", "No key on this machine.");
      const guardado = yield* comContexto(lerPostoDeLado(pasta, chave, source.id, semCasa()));
      if (guardado === null) return yield* erro("not-found", "That copy is no longer here.");
      let entradas = entradasDoCofre(guardado.cofre);
      // Another machine takes a limited request: without the old versions the entries still come back.
      let semVersoes = 0;
      if (host !== null && entradasEmJson(entradas).length > MAX_PEDIDO_LONGE) {
        entradas = entradas.map((entrada) => {
          if (entrada.tipo === "cartao" || entrada.anteriores === undefined) return entrada;
          const { anteriores, ...resto } = entrada;
          semVersoes += anteriores.length;
          return resto;
        });
      }
      return {
        ok: true as const,
        format: "aside" as const,
        entradas,
        skipped: [],
        repetidas: [],
        semVersoes,
      };
    }
    if (!lido.ok) return lido;
    if (host !== null && entradasEmJson(lido.entradas).length > MAX_PEDIDO_LONGE) {
      return { ok: false as const, reason: "tooBig" as const };
    }
    const { contam, repetidas } = separarRepetidas(lido.entradas);
    return { ...lido, entradas: contam, repetidas, semVersoes: 0 };
  });

  const planearImportacao: JocaCofre["Service"]["planearImportacao"] = Effect.fn(
    "JocaCofre.planearImportacao",
  )(function* ({ source }) {
    const lido = yield* lerOrigem(source);
    if (!lido.ok) return { status: "unreadable", reason: lido.reason } as const;
    const comparacao = yield* executarOuFalhar<JocaVaultImportComparison>({
      op: "compararImportacao",
      entradas: lido.entradas,
    });
    const repeated: Array<NonNullable<JocaVaultImportReady["repeated"]>[number]> = [];
    for (const { key, outras, ultima } of lido.repetidas) {
      if (ultima.tipo === "cartao") continue;
      const lines = outras.length + 1;
      repeated.push(
        ultima.tipo === "login"
          ? { key, lines, kind: "login", name: ultima.username, site: ultima.origin }
          : { key, lines, kind: ultima.kind, name: ultima.label, site: ultima.sites[0] ?? "" },
      );
    }
    return {
      status: "ready",
      format: lido.format,
      skipped: lido.skipped,
      ...comparacao,
      ...(repeated.length === 0 ? {} : { repeated }),
    } as const;
  });

  const importar: JocaCofre["Service"]["importar"] = Effect.fn("JocaCofre.importarFicheiro")(
    function* ({ choices, source }) {
      const lido = yield* lerOrigem(source);
      if (!lido.ok) return yield* erro("invalid", "That file cannot be read.");
      const todas = new Set(choices.filter((c) => c.choice === "both").map(({ key }) => key));
      const outras = lido.repetidas
        .filter(({ key }) => todas.has(key))
        .flatMap((repetida) => repetida.outras);
      const resultado = yield* executarOuFalhar<JocaVaultImportResult>({
        op: "importarEntradas",
        // The other lines go after the last one, which is the one that fills.
        entradas: [
          ...lido.entradas,
          ...outras.map((entrada) =>
            entrada.tipo === "login" ? { ...entrada, reserva: true } : entrada,
          ),
        ],
        escolhas: [
          ...choices,
          ...outras.flatMap((entrada) =>
            entrada.tipo === "item" ? [{ key: entrada.key, choice: "both" as const }] : [],
          ),
        ],
      });
      return lido.semVersoes === 0
        ? resultado
        : {
            ...resultado,
            leftOutVersions: (resultado.leftOutVersions ?? 0) + lido.semVersoes,
          };
    },
  );

  const postosDeLado: JocaCofre["Service"]["postosDeLado"] = Effect.gen(function* () {
    const local = chave;
    if (local === undefined) return { copies: [] };
    const ficado = semCasa();
    const nomes = yield* comContexto(nomesPostosDeLado(pasta, ficado));
    const copias = yield* Effect.forEach(nomes, (nome) =>
      comContexto(lerPostoDeLado(pasta, local, nome, ficado)).pipe(
        Effect.map((guardado) => {
          if (guardado === null) return [];
          const { entradas } = copiaDe(guardado.cofre);
          return entradas === 0
            ? []
            : [
                {
                  id: nome,
                  savedAt: DateTime.formatIso(DateTime.makeUnsafe(guardado.guardadoEm)),
                  entries: entradas,
                },
              ];
        }),
        Effect.orElseSucceed(() => []),
      ),
    );
    return { copies: copias.flat().sort((a, b) => b.savedAt.localeCompare(a.savedAt)) };
  });

  const mostrarVersao: JocaCofre["Service"]["verVersao"] = (input) =>
    provas.exigir(input.proof, "reveal", input.id).pipe(
      Effect.andThen(
        executarOuFalhar<JocaVaultItemRevealed>({
          op: "verVersao",
          id: input.id,
          version: input.version,
        }),
      ),
    );

  const mostrar: JocaCofre["Service"]["mostrarItem"] = (input) =>
    provas
      .exigir(input.proof, "reveal", input.id)
      .pipe(
        Effect.andThen(
          executarOuFalhar<JocaVaultItemRevealed>({ op: "mostrarItem", id: input.id }),
        ),
      );

  const correrPromessa = Effect.runPromiseWith(contexto);
  const quantosNoCofre = (cofre: CofreGuardado) =>
    cofre.logins.length + cofre.cartoes.length + (cofre.itens ?? []).length;
  const seccaoDeCopia: SeccaoDeCopia = {
    id: "cofre",
    versao: 1,
    soEmMemoria: true,
    medir: async () => {
      const cofre = cofreAtual();
      if (cofre === null) return null;
      return {
        itens: quantosNoCofre(cofre),
        bytes: Buffer.byteLength(textoDoCofre(cofre), "utf8"),
      };
    },
    exportar: async () => {
      const cofre = cofreAtual();
      if (cofre === null) return null;
      return {
        itens: quantosNoCofre(cofre),
        ficheiros: [ficheiroDaMemoria("cofre.json", Buffer.from(textoDoCofre(cofre), "utf8"))],
      };
    },
    verificar: async ({ versao, memoria }) => {
      if (versao !== 1) throw new ErroDeCopia("versao", "The vault comes from a newer app.");
      const bytes = memoria.get("cofre.json");
      let novo: CofreGuardado;
      try {
        novo = cofreDoTexto(Buffer.from(bytes!).toString("utf8"));
      } catch {
        // Never the cause: it quotes the content.
        throw new ErroDeCopia("estragada", "The vault in the backup does not read.");
      }
      return {
        // A vault that does not open counts: it stays in the folder, but it is replaced.
        substitui: host !== null || leitura._tag === "Ilegivel" || temConteudo(cofreAtual()),
        preparar: (destinoDaCopia) =>
          correrPromessa(
            cadeado
              .withPermits(1)(
                Effect.gen(function* () {
                  if (origem.atual() !== null || destino.aMeio()) {
                    return yield* Effect.fail(new ErroDeCopia("conflito", "The vault is moving."));
                  }
                  if (chave === undefined) chave = yield* criarChavePropria(pasta);
                  yield* prepararCofre(destinoDaCopia, chave, novo);
                }),
              )
              .pipe(Effect.uninterruptible),
          ),
      };
    },
  };

  const recebidas = fazerRecebidas(path.join(config.stateDir, "joca-copias", "recebidas"));

  const itemParaPreencher: JocaCofre["Service"]["itemParaPreencher"] = Effect.fn(
    "JocaCofre.itemParaPreencher",
  )((pedido) =>
    executarOuFalhar<ItemParaPreencher>({ op: "itemParaPreencher", ...pedido }).pipe(
      Effect.orElseSucceed(() => ({ ok: false, reason: "unavailable" }) as const),
    ),
  );

  const usarChave: JocaCofre["Service"]["usarChave"] = Effect.fn("JocaCofre.usarChave")(function* <
    A extends Schema.Json,
    E,
    R,
  >(
    { nome, origin }: { readonly nome: string; readonly origin: string },
    uso: (chave: Redacted.Redacted<string>) => Effect.Effect<A, E, R>,
  ) {
    const item = yield* itemParaPreencher({ kind: "apiKey", origin, nome, campos: [] });
    if (!item.ok) return yield* erro(...SEM_CHAVE_DE_API[item.reason]);
    const chave = item.valores[0]!;
    const { limpar, falha } = semChave(chave);
    return yield* uso(Redacted.make(chave)).pipe(
      Effect.map((resposta) => limpar(resposta) as A),
      Effect.catchCause((causa) =>
        Cause.hasInterruptsOnly(causa) ? Effect.interrupt : Effect.fail(erro("io", falha(causa))),
      ),
    );
  });

  const servico = JocaCofre.of({
    pedirProva,
    exigirProva: provas.exigir,
    comecarRecuperacao,
    confirmarRecuperacao,
    mudar,
    cancelarMudanca,
    esperarMudanca,
    receberMudanca: Effect.fn("JocaCofre.receberMudanca")(receberMudanca, Effect.uninterruptible),
    varrerMudancas,
    varrerMaquinas,
    acessoRetirado,
    marcarTroca,
    casa: casaAgora,
    itens: executarOuFalhar({ op: "itens" }),
    guardarItem: Effect.fn("JocaCofre.guardarItem")((item) =>
      executarOuFalhar<JocaVaultItemsList>({ op: "guardarItem", item }),
    ),
    apagarItem: Effect.fn("JocaCofre.apagarItem")((id) =>
      executarOuFalhar<JocaVaultItemsList>({ op: "apagarItem", id }),
    ),
    mostrarItem: mostrar,
    planearImportacao,
    importar,
    postosDeLado,
    versoes: executarOuFalhar({ op: "versoes" }),
    verVersao: mostrarVersao,
    reporVersao: Effect.fn("JocaCofre.reporVersao")((input) =>
      executarOuFalhar<JocaVaultVersionsList>({ op: "reporVersao", ...input }),
    ),
    itemParaPreencher,
    usarChave,
    seccaoDeCopia,
    copiaRecebida: Effect.fn("JocaCofre.copiaRecebida")((pedido, quem) =>
      Effect.promise(() => recebidas(pedido, quem)),
    ),
    pedirCopia: Effect.fn("JocaCofre.pedirCopia")((environmentId, pedido) =>
      cliente === undefined ? Effect.succeed(null) : cliente.pedirCopia(environmentId, pedido),
    ),
    cofreDaqui,
    anotarCopia: Effect.fn("JocaCofre.anotarCopia")((copia) =>
      Effect.sync(() => void (copiaComCofre = copia)),
    ),
    estado,
    definirHost,
    definirCasa,
    executar,
    cartoes,
    juntarCartao,
    mudarCartao,
    tirarCartao,
    cartaoParaEntrar,
    aprovadores,
    inscrever,
    lerInscricao,
    decidirInscricao,
    tirarAprovador,
    varrerInscricoes,
    contemCartaoGuardado,
    revDoCartao,
    cumprimentar,
    abrirPedido,
    executarDeFora,
    impressao,
  });
  return servico;
});

export const layer = Layer.effect(JocaCofre, make);
