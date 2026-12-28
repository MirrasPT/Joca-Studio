import {
  type AssistantId,
  CommandId,
  isRuntimeModeAbove,
  type EnvironmentId,
  JOCA_REQUEST_MAX,
  type JocaActionKind,
  type JocaCapability,
  JocaChatAlways,
  type JocaChatPermission,
  type JocaLogOrigin,
  JocaPermission,
  type JocaPermissionDecideInput,
  type JocaPermissionPeerInput,
  type JocaPermissionPeerResult,
  type JocaPermissionVoiceInput,
  JocaPermissionError,
  JocaPermissionRequest,
  type JocaPermissionSetInput,
  type JocaRequestHidden,
  JocaRoutineError,
  type JocaPermissionsSnapshot,
  type JocaYoloChats,
  type RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { temSinaisEscondidos } from "@t3tools/shared/approvalText";
import { cabeNoAviso, NO_AVISO_DO_TELEMOVEL } from "@t3tools/shared/jocaAvisos";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  FERRAMENTAS_COM_APROVACAO_PROPRIA,
  FERRAMENTAS_DE_TERMINAL,
} from "../assistente/reg/regras/classificar.ts";
import { chaveDoPedido } from "../assistente/reg/regras/licencas.ts";
import {
  JOCA_REG_DIR,
  JOCA_REG_PEDIDO_EXPIRY_MS,
  JocaRegisto,
  type AcaoParaODono,
  type PedidoAoTravao,
  type VereditoDoTravao,
} from "../assistente/reg/tipos.ts";
import { limparSegredos } from "../assistente/reg/segredos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { type Lingua, linguaDaPessoa } from "../gasto/frases.ts";
import { comandosDaChamada } from "../comandos/chamada.ts";
import { lerComando, type OndeCorre } from "../comandos/ler.ts";
import { publicarAviso } from "../assistentes/avisar.ts";
import { registarDecisor } from "../avisos/decisores.ts";
import { abrirInteiros } from "../avisos/inteiros.ts";
import {
  comConfirmacao,
  dizOsArgumentos,
  MOTIVO_POR_LER,
  cabeAChamada,
  pedidoPorInteiro,
  semProvaDeLeitura,
  soLevaComando,
  soSeRecusa,
  textoDoAviso,
} from "../avisos/pedido.ts";
import { aprovaPorVoz } from "./porVoz.ts";
import { abrirEsperas, type PerguntaACasa, perguntarACasa, type SemCasa } from "./casaLonge.ts";
import { podePagar, semRisco } from "./poucas.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { pastasTemporarias } from "../comandos/temporarias.ts";
import { guardarParaORetomar } from "../copias/espera.ts";
import { dizerAoFio } from "../copias/guardados.ts";
import { mesmoAlvo, pedeSempre } from "../computador/programas.ts";
import { acaoNoGithub, comoTerminal, envioDosGuioes } from "../github/chamada.ts";
import { regraDoGithub } from "../github/regraRegisto.ts";
// JOCA: TAREFAS
import { ALVO_DE_LIGAR, ALVO_DE_MUDAR, registarAnulador } from "../tarefas/ligacao.ts";
import {
  type Classificada,
  classificar,
  comOutroACorrer,
  leDeFora,
  lerPedidoDeComando,
  type Necessidade,
  type PedidoDoFornecedor,
  soLe,
  unicas,
} from "./classificar.ts";
import { antesDaAcao, naLingua } from "./cartao.ts";
import { hashDoEndereco } from "./destinatarios.ts";
import {
  abrirEmCurso,
  chaveDoFicheiro,
  lugaresDoChat,
  ondePodeMexer,
  pastaDoFicheiro,
} from "./emCurso.ts";
import type { Visto } from "./pagina.ts";
import {
  carregaAsCegas,
  definirMoradas,
  deixarNaApp,
  type Moradas,
  soOlhaNoBrowser,
  vaiAPropriaApp,
} from "./propriaApp.ts";
import { deixarEntrar, type LicencaDoSite, licencaDe, valeNoSite } from "./site.ts";
import { perfilDaPasta } from "../assistente/perfil.ts";
import { cobre, familiasDe, familiaValida, frasesDe, pedeCadaVez } from "./familia.ts";
import { abrirSempreNoChat } from "./sempreNoChat.ts";
import type { ModoYolo, Ordem, OrdemDescrita } from "./ordens.ts";
import { abrirYolo, fraseDoYolo } from "./yolo.ts";
import { caminhoReal, dentroDe, eDoSistema } from "./caminhos.ts";
import { novoRelogio } from "./orcamento.ts";
import { LER_CHAVES, POR_LER } from "./perceber.ts";
import { dadosDaApp } from "./protegido.ts";
import {
  fraseDaAcao,
  MOTIVO_ILEGIVEL,
  MOTIVO_OCUPADO,
  MOTIVO_CORTADO,
  MOTIVO_GUIAO_POR_VER,
  MOTIVO_ORDEM_RECUSADA,
  MOTIVO_PEDIR,
  MOTIVO_POR_DIZER,
  MOTIVO_PROTEGIDO,
  MOTIVO_SEM_REGRA,
  MOTIVO_SUSPENSO,
  motivoNunca,
} from "./frases.ts";
import { soLeNaRotina } from "./leituraDeRotina.ts";
import {
  definirPassaPergunta,
  type PassaPergunta,
  regrasDoOutroLado,
  type SimDoOutroLado,
} from "./regrasRegisto.ts";

/** `cd ~/site && git push` acts in `site`: the folder its last program runs in, when known. */
const ondeAcaba = (texto: string, onde: OndeCorre): string | null =>
  lerComando(texto, onde).corridas.findLast(({ programa }) => programa !== "cd")?.pastas[0] ??
  onde.pasta;

/** The folder a command starts in; `daqui` when the call does not say. Null: it is no command. */
const pastaDoComando = (pedido: PedidoAoTravao, daqui: string | null): string | null => {
  if (pedido.superficie === "fornecedor") {
    const { requestKind, prompt } = pedido.argumentos as PedidoDoFornecedor;
    return requestKind === "command"
      ? (lerPedidoDeComando(prompt ?? "").cwd ?? pedido.pasta ?? daqui)
      : null;
  }
  if (!FERRAMENTAS_DE_TERMINAL.has(pedido.ferramenta)) return null;
  const [comando] = comandosDaChamada({ ...pedido, superficie: pedido.superficie });
  return comando === undefined
    ? daqui
    : (ondeAcaba(comando.texto, { ...comando, pasta: comando.pasta ?? daqui }) ?? daqui);
};

/**
 * Whether the card already says all of the call: each value it carries is in `texto`. A command is
 * there word for word: the part that needs a «yes» says nothing without the `cd` before it.
 */
const mostraAChamada = (texto: string, { superficie, argumentos }: PedidoAoTravao): boolean => {
  if (superficie === "fornecedor") {
    const { requestKind, prompt = "", chamada = "" } = argumentos as PedidoDoFornecedor;
    if (!texto.includes(chamada)) return false;
    // Its words name the files, never what is written in them.
    if (requestKind === "file-change") return false;
    if (requestKind !== "command") return prompt !== "" && texto.includes(prompt);
    const { comando, rede } = lerPedidoDeComando(prompt);
    return comando !== "" && texto.includes(comando) && (rede === null || texto.includes(rede));
  }
  return soLevaComando(argumentos)
    ? texto.includes((argumentos as { readonly command: string }).command)
    : dizOsArgumentos(texto, argumentos);
};

/** A provider that asks to change a file and does not say what to: the person has to know it. */
const escritaPorVer = ({ superficie, argumentos }: PedidoAoTravao): boolean => {
  const { requestKind, diff, chamada, prompt } = argumentos as PedidoDoFornecedor;
  return (
    superficie === "fornecedor" &&
    requestKind === "file-change" &&
    !diff &&
    !chamada &&
    !(prompt ?? "").split("\n").every((linha) => /^delete /u.test(linha))
  );
};

/** `Fora`: no assistant answers for this chat, so its calls are none of this service's business. */
export type Avaliacao = VereditoDoTravao | { readonly _tag: "Fora" };

export class JocaPermissoes extends Context.Service<
  JocaPermissoes,
  {
    readonly avaliar: (
      pedido: PedidoAoTravao,
      opcoes?: {
        /** What the chat last saw in a browser or on the screen. */
        readonly visto?: Visto | undefined;
        /** Refuses what is refused but asks only for GitHub: another part of the server asks the rest. */
        readonly soRecusar?: boolean;
        /** What the app's own GitHub tool found that needs the owner; the call is not read again. */
        readonly doDono?: AcaoParaODono;
        /** What a «sim» is tied to besides the arguments, such as a press's page. Only ever hashed. */
        readonly preso?: ReadonlyArray<string>;
      },
    ) => Effect.Effect<Avaliacao, JocaPermissionError>;
    /**
     * For JOCA's rules, once no assistant answers for the chat: the «once» given to this very call
     * while one did, spent now, or the card where it still waits. `chave`: `chaveDoPedido`.
     */
    readonly gastarSim: (
      threadId: ThreadId,
      chave: string,
    ) => Effect.Effect<SimDoOutroLado, JocaPermissionError>;
    readonly ler: (
      assistantId?: AssistantId,
    ) => Effect.Effect<JocaPermissionsSnapshot, JocaPermissionError>;
    /** The current snapshot first, then one after each change. */
    readonly mudancas: (
      assistantId?: AssistantId,
    ) => Stream.Stream<JocaPermissionsSnapshot, JocaPermissionError>;
    /** Only ever called for a person: no tool reaches this, `definir` or `suspender`. */
    readonly decidir: (
      input: JocaPermissionDecideInput & {
        readonly by: string;
        readonly porVoz?: boolean;
        /** The session that answers, which `proof` was given to. */
        readonly aparelho?: string | undefined;
        /** Set for an answer that comes from a notice: whether the notice shows all of it. */
        readonly lidoNoAviso?: boolean;
      },
    ) => Effect.Effect<JocaPermissionRequest, JocaPermissionError>;
    /** A spoken answer: only this chat's request, only once, and nothing with a second step. */
    readonly decidirPorVoz: (
      input: JocaPermissionVoiceInput & { readonly by: string },
    ) => Effect.Effect<JocaPermissionRequest, JocaPermissionError>;
    readonly definir: (
      input: JocaPermissionSetInput & { readonly by: string },
    ) => Effect.Effect<ReadonlyArray<JocaPermission>, JocaPermissionError>;
    /**
     * What the owner allowed in a chat for good, whichever half of the approvals asked. It also answers
     * the open requests of that chat it covers. As `decidir`, only ever for a person.
     */
    readonly permitirNoChat: (input: {
      readonly threadId: ThreadId;
      readonly noChat: JocaChatAlways;
      readonly by: string;
    }) => Effect.Effect<void, JocaPermissionError>;
    readonly cobreNoChat: (
      threadId: ThreadId,
      noChat: JocaChatAlways,
    ) => Effect.Effect<boolean, JocaPermissionError>;
    readonly retirarNoChat: (
      id: string,
    ) => Effect.Effect<ReadonlyArray<JocaChatPermission>, JocaPermissionError>;
    /**
     * Turns YOLO mode on or off in a chat, where only payments ask. Turned on, it also answers what
     * waits there. As `decidir`, only ever for a person.
     */
    readonly definirYolo: (input: {
      readonly threadId: ThreadId;
      readonly on: boolean;
      readonly by: string;
    }) => Effect.Effect<JocaYoloChats, JocaPermissionError>;
    /** Whether a chat is in YOLO mode now, or works for one that is. */
    readonly emYolo: (threadId: ThreadId) => Effect.Effect<boolean>;
    /** The same, and when it is on but someone else wrote the turn, what the owner said of that. */
    readonly modoYolo: (threadId: ThreadId) => Effect.Effect<ModoYolo>;
    readonly descreverOrdem: (ordem: Ordem) => Effect.Effect<OrdemDescrita, JocaPermissionError>;
    /** As `decidir`, only ever for a person. It counts for that message only. */
    readonly responderOrdem: (
      ordem: Pick<Ordem, "messageId" | "threadId">,
      confirmada: boolean,
    ) => Effect.Effect<void, JocaPermissionError>;
    /**
     * What YOLO mode answers to a request that a provider already shows; null leaves it there.
     * `soPelaRegra`: it is shown only for the GitHub rule to look at.
     */
    readonly passaEmYolo: (
      pedido: PedidoAoTravao,
      opcoes?: { readonly soPelaRegra?: boolean },
    ) => Effect.Effect<VereditoDoTravao | null, JocaPermissionError>;
    /** One each time the mode is turned on in a chat, or an order there is confirmed. */
    readonly yoloLigado: Stream.Stream<void>;
    /** What «always in this chat» would be for a call no assistant answers for. */
    readonly noChatDaChamada: (
      pedido: PedidoAoTravao,
      visto?: Visto,
    ) => Effect.Effect<JocaChatAlways, JocaPermissionError>;
    readonly suspender: (
      suspended: boolean,
      by: string,
    ) => Effect.Effect<{ readonly suspendedAt: string | null }, JocaPermissionError>;
    readonly suspensoEm: Effect.Effect<string | null, JocaPermissionError>;
    /** A command that was let through ended, or goes on behind the chat (`continua`). */
    readonly comandoAcabou: (chamada: string, continua: boolean) => Effect.Effect<void>;
    /** A call that will never say that it ended, or the subagent that was running it, is over. */
    readonly comandoParou: (quem: string, daMae?: boolean) => Effect.Effect<void>;
    readonly voltaAcabou: (threadId: ThreadId, quando: number) => Effect.Effect<void>;
    /**
     * A turn starts in an agent that does not tell of all it does. True: a command that is running
     * relies on the folders it will work in.
     */
    readonly outroFornecedorComecou: (
      threadId: ThreadId,
      assistantId: AssistantId | null,
    ) => Effect.Effect<boolean, JocaPermissionError>;
    /** The variables of the accounts this assistant may not use, emptied. */
    readonly ambienteDasContas: (
      assistantId: AssistantId | null,
    ) => Effect.Effect<Record<string, Redacted.Redacted<string>>, JocaPermissionError>;
    readonly tetoDoModo: (driver: string) => RuntimeMode;
    /** Someone else's text told the assistant what to do. Tells the person; changes nothing. */
    readonly avisarDeOrdem: (input: {
      readonly assistantId: AssistantId;
      readonly threadId: ThreadId;
      readonly source: string;
      readonly summary: string;
    }) => Effect.Effect<void>;
    readonly varrer: Effect.Effect<void>;
    /** Answers the machine that one of this machine's assistants has a bot on. */
    readonly deLonge: (input: {
      /** Its `environmentId` is already the one of the link it came by. */
      readonly pergunta: JocaPermissionPeerInput;
      /** What that machine is called here. */
      readonly maquina: string;
    }) => Effect.Effect<JocaPermissionPeerResult, JocaPermissionError>;
    /** Tells the chats here what the person answered on their assistant's machine. */
    readonly verRespostas: Effect.Effect<void>;
  }
>()("t3/joca/permissoes/JocaPermissoes") {}

const PERMITIR: Avaliacao = { _tag: "Permitir" };
const FORA: Avaliacao = { _tag: "Fora" };
const bloquear = (motivo: string): Avaliacao => ({ _tag: "Bloquear", motivo });
const MAX_ABERTOS = 50;
/** The table and `JocaPermissionRequest.description` keep 300 characters; two are for the mark. */
const MAX_CURTO = 298;
/** The assistant's machine puts the name of this one before what it shows. */
const MAX_MAQUINA = 40;
const MAX_CURTO_LONGE = MAX_CURTO - MAX_MAQUINA - "Em «»: ".length - 1;
const MAX_INTEIRO_LONGE = JOCA_REQUEST_MAX - (MAX_CURTO - MAX_CURTO_LONGE);
const MAX_FIOS = 2000;
const DE_FORA_MS = 60 * 60 * 1000;

const PermissionRow = JocaPermission;
const decodePermissions = Schema.decodeUnknownEffect(Schema.Array(PermissionRow));
const {
  canAlways: _canAlways,
  byVoice: _byVoice,
  hidden: _hidden,
  chatAlways: _chatAlways,
  everyTime: _everyTime,
  ...requestFields
} = JocaPermissionRequest.fields;
const RequestRow = Schema.Struct({
  ...requestFields,
  contactHashes: Schema.NullOr(Schema.fromJsonString(Schema.Array(Schema.String))),
  noticeId: Schema.NullOr(Schema.String),
  noChat: Schema.NullOr(Schema.fromJsonString(JocaChatAlways)),
  /** Null: from before, or from a machine that does not say. */
  yoloAsks: Schema.NullOr(Schema.Int),
});
type RequestRow = typeof RequestRow.Type;
const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(RequestRow));
const eErroDePermissao = Schema.is(JocaPermissionError);
/** With when it was decided: null while the chat still waits for the answer. */
const decodeRequestsDecididos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...RequestRow.fields, decidedAt: Schema.NullOr(Schema.String) })),
);
const encodeHashes = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeNoChat = Schema.encodeSync(Schema.fromJsonString(JocaChatAlways));

const trancada = (capability: JocaCapability) => capability === "pay" || capability === "buy";

/**
 * The owner's rule: a main branch, publishing and deleting there are asked about every time. So is
 * pressing what could not be read.
 */
const SO_UMA_VEZ = new Set([
  "publish:github",
  "publish:terminal",
  "delete:github",
  "access:screen:unread",
  // Code, or what could not be followed: each time it is something else.
  "access:programs",
  `access:${POR_LER}`,
  "access:project",
  `access:${LER_CHAVES}`,
  "access:network",
  "access:network:any",
  // Scripts of a project, or whatever a provider wants outside its limits.
  "access:terminal",
  // Without a folder that was seen, a «yes» would be for the whole computer.
  "access:files",
  "delete:files",
  // Its own «Approve» is there, see `propriaApp.ts`.
  "access:browser:app",
  "access:browser:press",
  // What runs by itself later: shell settings, hooks, start-up files, the tools of every chat.
  "access:tools",
]);
/** Work left for later, or for another agent: the next one is something else. */
const PARA_MAIS_TARDE = /^later(?::|$)/u;
/** Only these two are kept for a folder: `files:<folder>`. */
const DE_FICHEIROS = /^files(?::|$)/u;
const eDeFicheiros = ({ capability, target }: Pick<RequestRow, "capability" | "target">) =>
  (capability === "delete" || capability === "access") && DE_FICHEIROS.test(target);
/** They set what runs by itself, at an hour or at sign-in, or what the agents themselves obey. */
const POE_A_CORRER =
  /^programs:(?:crontab|at|batch|launchctl|systemctl|loginctl|schtasks|claude|codex|gemini|opencode|cursor-agent)(?:@|$)/iu;
/**
 * All that an «always» may be kept for, and nothing else: a target that is not here is asked each
 * time. Of other servers and of the providers, only a tool the server itself declares read-only, by
 * its own name and in one project (`read:<server> <tool>@<folder>`): the rest may start another agent, write to one, leave work for later or drive a screen. `*` is
 * what the owner sets in the settings, and `mcp:gws` the command of that name, not a server.
 */
const PODE_FICAR =
  /^(?:\w+:\*$|access:(?:browser|browser:look|screen|computer|vault)$|access:(?:computer|vault|connection|tasks-write|domain|programs|files):|access:read:.+@(?:[\\/]|[a-zA-Z]:)|(?:access|delete):mcp:gws$|send:(?:email|web|screen)$|publish:(?:screen$|preview:)|delete:(?:app|screen)$|delete:(?:files|connection):)/u;
/** Asked each time now; the app of before had it all, and goes on as it was. */
const TINHA_ANTES = /^(?:mcp:|browser:outside$)/u;
const soUmaVez = ({ capability, target }: Pick<RequestRow, "capability" | "target">) =>
  !PODE_FICAR.test(`${capability}:${target}`) ||
  trancada(capability) ||
  SO_UMA_VEZ.has(`${capability}:${target}`) ||
  (capability === "access" && (POE_A_CORRER.test(target) || PARA_MAIS_TARDE.test(target))) ||
  (DE_FICHEIROS.test(target) && eDoSistema(target.slice("files:".length))) ||
  // The real mouse, system settings, the task manager, password managers: never «always».
  target.startsWith("mouse:") ||
  // JOCA: TAREFAS — connecting a task service, which has no address yet; deleting in one.
  target.startsWith(ALVO_DE_LIGAR) ||
  (capability === "delete" && target.startsWith(ALVO_DE_MUDAR)) ||
  (target.startsWith("computer:") && pedeSempre(target.slice("computer:".length)));

// JOCA: TAREFAS — «never» on using the task service's account covers changing and deleting in it.
const recusaDaConta = (
  permissao: Pick<JocaPermission, "effect" | "capability" | "target">,
  { capability, target }: Pick<Necessidade, "capability" | "target">,
) =>
  permissao.effect === "deny" &&
  target.startsWith(ALVO_DE_MUDAR) &&
  (permissao.capability === "access" || permissao.capability === capability) &&
  [target, `connection:${target.slice(ALVO_DE_MUDAR.length)}`, "*"].includes(permissao.target);

/** How long an answer about «Travar tudo» on the assistant's machine is good for. */
const COM_CASA_MS = 3_000;
/** A machine that did not answer is not asked again at every step. */
const SEM_CASA_MS = 10_000;
/** What needs no permission does not wait longer than this for that answer. */
const SABER_SE_PAROU_MS = 3_000;

const podeSempre = (pedido: Pick<RequestRow, "capability" | "target" | "reason">) =>
  !soUmaVez(pedido) && pedido.reason !== "new-contact";

/**
 * What was allowed on the assistant's own machine and counts on another too. A folder, a program or
 * the computer there is not the one here; a «never» counts everywhere.
 */
const VALE_LONGE = /^(?:\*|browser|browser:look|email|web|domain:.+)$/u;
const valeLonge = ({ effect, target }: Pick<JocaPermission, "effect" | "target">) =>
  effect === "deny" || VALE_LONGE.test(target);

/** With few approvals these still ask: secrets, the app itself, blind presses, what has no limits. */
const PROTEGIDO_SEMPRE =
  /^(?:vault(?::|$)|tools$|terminal$|browser:(?:app|press)$|screen:unread$|mouse:)/u;
/** Of these only the name is known: what they do is looked at again, by `semRisco`. */
const SO_O_NOME = /^(?:programs:|mcp:|computer$|browser(?:$|:outside$))/u;
/**
 * The person chose to be asked only before publishing, deleting or paying. What could not be read
 * whole still asks, as it may do any of the three; so does writing to someone for the first time.
 */
const soOEssencial = (precisa: Necessidade, conhecida: (target: string) => boolean): boolean => {
  const { capability, target } = precisa;
  if (precisa.porVer === true || precisa.cortada === true || precisa.porDizer === true)
    return false;
  if (capability === "publish") return target.startsWith("preview:");
  // A request with a body to a site; the command says whether it deletes there.
  if (capability === "send") return target === "web" && conhecida("programs:");
  if (capability !== "access") return false;
  if (SO_O_NOME.test(target) && !conhecida(target)) return false;
  return !(
    PROTEGIDO_SEMPRE.test(target) ||
    target === LER_CHAVES ||
    POE_A_CORRER.test(target) ||
    PARA_MAIS_TARDE.test(target) ||
    target.startsWith(ALVO_DE_LIGAR) ||
    (target.startsWith("computer:") && pedeSempre(target.slice("computer:".length)))
  );
};

/**
 * In YOLO mode these still ask: they reach the permissions and approvals themselves, or press what
 * nobody saw, which may be a purchase.
 */
const PEDE_EM_YOLO = /^(?:tools$|browser:(?:app|press)$)/u;
/** In the list of what chats may do, a chat in YOLO mode is this and its own id. */
const DO_YOLO = "yolo:";
/** They ask the person something of their own: a yes from here would leave it without its answer. */
const PERGUNTAM: ReadonlySet<string> = new Set([
  "AskUserQuestion",
  "ExitPlanMode",
  "EnterPlanMode",
]);
/** Nothing else asks about it, the provider included. */
const aprovadoSe = ({ ferramenta }: PedidoAoTravao) =>
  PERGUNTAM.has(ferramenta)
    ? ({ _tag: "Permitir" } as const)
    : ({ _tag: "Permitir", aprovada: true } as const);
export const correuEmYolo = (lingua: Lingua): string =>
  lingua === "pt" ? "Modo YOLO: correu sem perguntar." : "YOLO mode: it ran without asking.";

const necessidadeDoDono = (pedido: PedidoAoTravao, acao: AcaoParaODono): Necessidade => ({
  capability: acao.tipo,
  target:
    acao.tipo === "delete" ||
    pedido.superficie === "t3" ||
    pedido.ferramenta.startsWith("mcp__") ||
    /\b(?:git|gh)\b|api\.github/.test(acao.descricao)
      ? "github"
      : "terminal",
  descricao: acao.descricao,
});

/** Signs that turn a text around or hide in it: another machine's words may come with them. */
const INVISIVEIS = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu;

/** Cut with its mark: what is not shown is never passed off as all there is. */
const cortar = (texto: string, maximo: number) =>
  texto.length <= maximo ? texto : `${texto.slice(0, maximo)}…`;

/** Joins texts in at most `maximo` characters without dropping any: the long ones are cut. */
const repartir = (textos: ReadonlyArray<string>, maximo: number, entre: string): string => {
  const total = textos.length;
  const largura = Math.floor((maximo - entre.length * (total - 1)) / total);
  // Short ones leave their room to the rest.
  const curtos = textos.filter((texto) => texto.length <= largura);
  const sobra = curtos.reduce((soma, texto) => soma + largura - texto.length, 0);
  const compridos = total - curtos.length;
  const cada = largura + (compridos === 0 ? 0 : Math.floor(sobra / compridos));
  return textos
    .map((texto) => (texto.length <= cada ? texto : `${texto.slice(0, Math.max(cada - 1, 1))}…`))
    .join(entre);
};

/** What another machine, or an old row, says is looked at again before it counts for anything. */
const noChatDoPedido = ({
  noChat,
  capability,
  target,
}: Pick<RequestRow, "noChat" | "capability" | "target">) =>
  noChat === null ||
  !("families" in noChat) ||
  (!pedeCadaVez(capability, target) && noChat.families.every(familiaValida))
    ? noChat
    : ({ everyTime: true } as const);

/** What the card says of it. With «Para sempre» on it, it does not say it is always asked. */
export const escolhaNoChat = (
  noChat: JocaChatAlways | null | undefined,
  lingua: Lingua,
  canAlways = false,
): Pick<JocaPermissionRequest, "chatAlways" | "everyTime"> =>
  noChat == null
    ? {}
    : "families" in noChat
      ? { chatAlways: cortar(frasesDe(noChat.families, lingua), 999) }
      : canAlways
        ? {}
        : { everyTime: true };

const paraFora = (
  { contactHashes: _, noticeId: __, yoloAsks: ___, noChat, ...pedido }: RequestRow,
  escondidos: ReadonlyMap<string, JocaRequestHidden>,
  lingua: Lingua,
) => {
  const hidden = escondidos.get(pedido.id);
  // From another machine only this once: what is kept here is for this one.
  const canAlways = pedido.threadEnvironmentId === null && podeSempre(pedido);
  return {
    ...pedido,
    canAlways,
    ...escolhaNoChat(noChatDoPedido({ ...pedido, noChat }), lingua, canAlways),
    ...(hidden === undefined ? {} : { hidden }),
  } satisfies JocaPermissionRequest;
};

const dizerQueRecusou = (descricao: string) =>
  `[Joca Studio] A pessoa recusou: ${descricao} Segue sem isso e não tentes por outra via.`;
const dizerQueAprovou = (descricao: string) =>
  `[Joca Studio] A pessoa aprovou, só desta vez: ${descricao} Repete agora exatamente a mesma chamada e continua.`;

const dizerQuePermitiuNoChat = (descricao: string) =>
  `[Joca Studio] A pessoa permitiu isto sempre neste chat: ${descricao} Repete agora a chamada e continua.`;

export const dizerQueLigouYolo = (descricao: string) =>
  `[Joca Studio] A pessoa ligou o modo YOLO neste chat e isto já não precisa de aprovação: ${descricao} Repete agora a chamada e continua.`;

const semResposta = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((cause) => Effect.logError("The permissions database failed", { cause })),
    Effect.mapError(
      () => new JocaPermissionError({ reason: "io", detail: "Could not read the permissions." }),
    ),
  );

/** Codex and the others only ask before acting below full access; Claude's hook stops it anyway. */
export const tetoDoModo = (driver: string): RuntimeMode =>
  driver === "claudeAgent"
    ? "full-access"
    : driver === "codex"
      ? "auto-accept-edits"
      : "approval-required";

const tipoNoRegisto = (capability: JocaCapability): JocaActionKind | null =>
  capability === "access" ? null : capability;

/**
 * How many times the rest of the server goes before each request is read: enough for the answer to
 * the one before it to leave, and for what a screen asks. With nothing to do they take no time.
 */
const VOLTAS = 20;

/** How long after a request ended its own machine may still say how. */
const ESPERA_POR_CASA_MS = 60 * 60 * 1000;
/** Requests just made are looked at each time; the older ones, once in this many. */
const RECENTE_MS = 10 * 60 * 1000;
const VOLTAS_DOS_ANTIGOS = 6;

/** For how long a command waits for another that is running, before it is asked about. */
const ESPERA_PELO_OUTRO_MS = 4000;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const registo = yield* JocaRegisto;
  const settings = yield* ServerSettings.ServerSettingsService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const { baseDir, port, stateDir } = yield* ServerConfig.ServerConfig;
  const dados = dadosDaApp(baseDir);
  /** What the 300 clean characters of the table leave out. */
  const inteiros = yield* abrirInteiros;
  /** What chats here asked on the machine of their assistant. */
  const esperas = yield* abrirEsperas;
  const noChats = yield* abrirSempreNoChat;
  const yolos = yield* abrirYolo;
  const yoloLigado = yield* PubSub.unbounded<void>();
  const scope = yield* Effect.scope;
  const changes = yield* PubSub.sliding<void>(1);
  const cadeado = yield* Semaphore.make(1);
  /** When each chat last read something from outside, to say so on the card. */
  const lidosDeFora = new Map<ThreadId, number>();
  /** The site each chat was let into just now, see `site.ts`. A restart forgets them. */
  const sites = new Map<ThreadId, LicencaDoSite>();
  const lingua = settings.getSettings.pipe(
    Effect.map(linguaDaPessoa),
    Effect.orElseSucceed(() => "en" as const),
  );

  const poucasAprovacoes = settings.getSettings.pipe(
    Effect.map(({ jocaMinimalApprovals }) => jocaMinimalApprovals),
    Effect.orElseSucceed(() => false),
  );

  const novoId = random.uuidV4().pipe(Effect.orDie);
  const iso = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));
  const agora = Clock.currentTimeMillis;
  const clock = yield* Clock.Clock;
  const relogio = novoRelogio(() => clock.currentTimeMillisUnsafe());
  const emCurso = abrirEmCurso(`${stateDir}/${JOCA_REG_DIR}/comandos-em-curso.json`, () =>
    clock.currentTimeMillisUnsafe(),
  );
  /** To read one request the server stops: only one at a time, and the rest of it goes between. */
  const vez = yield* Semaphore.make(1);
  const publicar = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

  /** With the folder it is about, unless that is the whole home folder, one above it or a disk. */
  const comPasta = (precisa: Necessidade): Necessidade => {
    const pasta = precisa.pasta?.replace(/\/$/u, "") ?? "";
    const target = `files:${pasta}`;
    return !eDeFicheiros(precisa) ||
      !/^(?:[a-z]:)?\/[^/]/iu.test(pasta) ||
      target.length > 200 ||
      [dados.casa, caminhoReal(dados.casa)].some((casa) => dentroDe(casa, pasta, true))
      ? precisa
      : { ...precisa, target };
  };

  const permissoesDe = (assistantId?: AssistantId) =>
    sql`
      SELECT permission_id AS id, assistant_id AS "assistantId", capability, target, effect, source,
        granted_by AS "grantedBy", granted_at AS "grantedAt", last_used_at AS "lastUsedAt"
      FROM assistant_permissions
      WHERE revoked_at IS NULL AND ${
        assistantId === undefined ? sql`1 = 1` : sql`assistant_id = ${assistantId}`
      }
      ORDER BY granted_at, permission_id
    `.pipe(Effect.flatMap(decodePermissions));

  const colunasDoPedido = sql`
    request_id AS id, assistant_id AS "assistantId", thread_id AS "threadId",
    thread_environment_id AS "threadEnvironmentId", capability, target, description, reason, state,
    created_at AS "createdAt", expires_at AS "expiresAt", contact_hashes_json AS "contactHashes",
    notice_id AS "noticeId", chat_always_json AS "noChat", yolo_asks AS "yoloAsks"
  `;

  const suspensoEm = sql<{ suspendedAt: string | null }>`
    SELECT suspended_at AS "suspendedAt" FROM assistants_control
  `.pipe(
    Effect.map(([linha]) => linha?.suspendedAt ?? null),
    semResposta,
  );

  const lerMoradas = sql<{ urls: string }>`
    SELECT urls_json AS urls FROM peer_environment_links
  `.pipe(
    Effect.map((linhas) =>
      linhas
        .flatMap(({ urls }) => urls.match(/https?:\/\/[^"\\\s]+/gu) ?? [])
        .flatMap((url) => URL.parse(url)?.origin ?? []),
    ),
    // Without the links, this server's own address is still known.
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
    Effect.map((origens): Moradas => ({ porta: port, origens })),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => definirMoradas(lerMoradas)),
    (tirar) => Effect.sync(tirar),
  );

  const lerContexto = Effect.fnUntraced(function* (
    threadId: ThreadId,
    assistantId: AssistantId | null,
  ) {
    const [linha] = yield* sql<{
      title: string;
      worktree: string | null;
      projectRoot: string | null;
      home: string | null;
      name: string | null;
    }>`
      SELECT t.title, json_extract(t.payload_json, '$.worktreePath') AS worktree,
        p.workspace_root AS "projectRoot", a.workspace_root AS home, a.name
      FROM orchestration_v2_projection_threads AS t
      LEFT JOIN projection_projects AS p ON p.project_id = t.project_id
      LEFT JOIN assistants AS a ON a.assistant_id = ${assistantId}
      WHERE t.thread_id = ${threadId}
    `;
    const daqui = linha?.worktree ?? linha?.projectRoot ?? null;
    const suas = [daqui, linha?.home].filter(
      (pasta): pasta is string => typeof pasta === "string" && pasta !== "",
    );
    // Nearly always inside the app's data already; one kept elsewhere is no less another's.
    const outras = yield* sql<{ pasta: string }>`
      SELECT workspace_root AS pasta FROM assistants WHERE assistant_id IS NOT ${assistantId}
    `;
    return {
      dados: {
        ...dados,
        chaves: [...(dados.chaves ?? []), ...outras.map(({ pasta }) => pasta)],
      },
      titulo: linha?.title ?? "",
      nome: linha?.name ?? "Assistente",
      pasta: daqui,
      projeto: linha?.projectRoot ?? null,
      home: linha?.home ?? null,
      // The one from the app of before keeps the limits it had.
      estrito:
        perfilDaPasta(linha?.home) === "herdado"
          ? undefined
          : {
              projeto:
                typeof linha?.home === "string" &&
                (daqui === null || dentroDe(daqui, linha.home, true))
                  ? null
                  : daqui,
            },
      suas,
      pastas: [...suas, ...pastasTemporarias()].filter((pasta) => pasta !== ""),
    };
  });

  const conhecidos = (assistantId: AssistantId, canal: string, hashes: ReadonlyArray<string>) =>
    hashes.length === 0
      ? Effect.succeed(false)
      : sql<{ total: number }>`
          SELECT COUNT(*) AS total FROM assistant_contacts
          WHERE assistant_id = ${assistantId} AND channel = ${canal}
            AND address_hash IN ${sql.in(hashes)}
        `.pipe(Effect.map(([linha]) => linha?.total === new Set(hashes).size));

  const anotar = (input: {
    readonly origem: JocaLogOrigin;
    readonly assistantId: AssistantId | null;
    readonly threadId?: ThreadId;
    readonly capability: JocaCapability | null;
    readonly acao: string;
    readonly result: "ok" | "blocked" | "asked" | "approved" | "declined" | "expired" | "skipped";
    readonly detail?: string;
  }) =>
    registo.registar({
      origin: input.origem,
      kind: "rule",
      action: input.acao,
      actionKind: input.capability === null ? null : tipoNoRegisto(input.capability),
      result: input.result,
      ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      ...(input.assistantId === null ? {} : { assistantId: input.assistantId }),
      ...(input.detail === undefined ? {} : { detail: input.detail }),
    });

  /** The «once» for this very call, spent in the same statement: two calls at once share nothing. */
  const gastarLicenca = (
    threadId: ThreadId,
    chave: string,
    momento: string,
    ambiente: EnvironmentId | null = null,
    pedido: string | null = null,
  ) =>
    sql<{ id: string }>`
      UPDATE assistant_permission_requests SET state = 'used'
      WHERE thread_id = ${threadId} AND thread_environment_id IS ${ambiente}
        AND (call_key = ${chave} OR request_id = ${pedido}) AND state = 'approved'
        AND decision = 'once' AND expires_at > ${momento}
      RETURNING request_id AS id
    `.pipe(Effect.map((linhas) => linhas.length > 0));

  // The requests a spoken "yes" may approve, see `porVoz.ts`. Kept in memory, so after a restart
  // the open ones are answered on screen.
  const aprovaveisPorVoz = new Set<string>();
  /** The key JOCA's rules give the call of each request, when they would ask about it too. */
  const nasRegras = new Map<string, string>();
  /** The agent did not say what it writes: a notice only declines it. */
  const porVerNoAviso = new Set<string>();
  /** A «sim» would not let it run: the assistant has to write it another way. */
  const simNaoChega = new Set<string>();

  /** The last time the person stopped the assistants, or let them go on again. */
  const ultimaParagem = sql<{ em: string }>`
    SELECT updated_at AS em FROM assistants_control
  `.pipe(Effect.map(([linha]) => (linha === undefined ? -1 : Date.parse(linha.em))));

  const gastarSim: JocaPermissoes["Service"]["gastarSim"] = Effect.fn("JocaPermissoes.gastarSim")(
    function* (threadId, chave) {
      const momento = iso(yield* agora);
      const daRegra = nasRegras.get(chave) ?? null;
      if (yield* gastarLicenca(threadId, chave, momento, null, daRegra)) {
        yield* publicar;
        return "sim";
      }
      const [aberto] = yield* sql<{ id: string; noticeId: string | null }>`
        SELECT request_id AS id, notice_id AS "noticeId" FROM assistant_permission_requests
        WHERE thread_id = ${threadId} AND thread_environment_id IS NULL
          AND (call_key = ${chave} OR request_id = ${daRegra})
          AND state = 'open' AND expires_at > ${momento}
      `;
      return aberto === undefined ? null : { noticeId: aberto.noticeId ?? aberto.id };
    },
    semResposta,
  );

  const pedir = Effect.fn("JocaPermissoes.pedir")(function* (input: {
    readonly threadId: ThreadId;
    /** The machine the chat is on; null: this one. */
    readonly ambiente: EnvironmentId | null;
    readonly ferramenta: string;
    readonly chave: string;
    readonly chaveNasRegras: string | null;
    readonly assistantId: AssistantId;
    readonly nome: string;
    readonly rotina: string | null;
    readonly lingua: Lingua;
    readonly falta: Pick<Necessidade, "capability" | "target">;
    /** Of who gets it, for `send`; null when it could not be read. */
    readonly hashes: ReadonlyArray<string> | null;
    readonly reason: JocaPermissionRequest["reason"];
    readonly descricao: string;
    /** All that is asked, when `descricao` hides or cuts some. */
    readonly inteiro: { readonly text: string; readonly hidden: JocaRequestHidden } | null;
    /** What one "yes" lets through pays, buys or deletes. */
    readonly confirmar: boolean;
    /** A "yes" said out loud may approve it. */
    readonly porVoz: boolean;
    readonly simChega: boolean;
    /** The agent did not say what it writes. */
    readonly escritaPorVer: boolean;
    /** Undefined from a machine that does not say. */
    readonly noChat: JocaChatAlways | undefined;
    /** Asked about in YOLO mode too. Undefined from a machine that does not say. */
    readonly pedeEmYolo: boolean | undefined;
  }) {
    const { ambiente, assistantId, falta, chave, hashes, threadId } = input;
    const milis = yield* agora;
    const momento = iso(milis);
    const expiresAt = iso(milis + JOCA_REG_PEDIDO_EXPIRY_MS);
    // A stale request would hold the place of the new one until the hourly sweep.
    yield* sql`
      UPDATE assistant_permission_requests SET state = 'expired'
      WHERE thread_id = ${threadId} AND thread_environment_id IS ${ambiente}
        AND call_key = ${chave}
        AND state IN ('open', 'approved') AND expires_at <= ${momento}
    `;
    const abertos = yield* sql`
      SELECT ${colunasDoPedido} FROM assistant_permission_requests
      WHERE assistant_id = ${assistantId} AND state = 'open' AND expires_at > ${momento}
        AND (capability = ${falta.capability} AND target = ${falta.target}
          OR thread_id = ${threadId} AND thread_environment_id IS ${ambiente}
            AND call_key = ${chave})
    `.pipe(Effect.flatMap(decodeRequests));
    const [repetido] = yield* sql<{ id: string; noticeId: string | null }>`
      SELECT request_id AS id, notice_id AS "noticeId" FROM assistant_permission_requests
      WHERE thread_id = ${threadId} AND thread_environment_id IS ${ambiente}
        AND call_key = ${chave} AND state = 'open'
    `;
    if (repetido !== undefined) return repetido.noticeId ?? repetido.id;
    const [{ total }] = (yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM assistant_permission_requests
      WHERE assistant_id = ${assistantId} AND state = 'open' AND expires_at > ${momento}
        AND thread_environment_id IS ${ambiente}
    `) as [{ total: number }];
    if (total >= MAX_ABERTOS) return null;
    const id = yield* novoId;
    const { inteiro } = input;
    const guardado = inteiro !== null && (yield* inteiros.guardar(id, { ...inteiro, expiresAt }));
    // Nobody could read all of it, so nobody could say yes. A machine from before is still answered.
    if (ambiente === null && inteiro !== null && !guardado) return "por ler";
    const partilhado = abertos.find(({ noticeId }) => noticeId !== null)?.noticeId ?? null;
    const noticeId = partilhado ?? `permission:${id}`;
    yield* sql`
      INSERT INTO assistant_permission_requests (
        request_id, assistant_id, thread_id, thread_environment_id, capability, target, tool, call_key, description,
        reason, contact_hashes_json, notice_id, state, created_at, expires_at, chat_always_json,
        yolo_asks
      ) VALUES (
        ${id}, ${assistantId}, ${threadId}, ${ambiente}, ${falta.capability}, ${falta.target},
        ${input.ferramenta}, ${chave}, ${input.descricao}, ${input.reason},
        ${hashes === null ? null : encodeHashes(hashes)}, ${noticeId}, 'open', ${momento},
        ${expiresAt}, ${input.noChat === undefined ? null : encodeNoChat(input.noChat)},
        ${input.pedeEmYolo === undefined ? null : Number(input.pedeEmYolo)}
      )
    `;
    // Only cut, and short enough: the notice itself shows all of it.
    if (!input.simChega) simNaoChega.add(id);
    const porVer = !input.simChega || input.escritaPorVer;
    if (porVer) porVerNoAviso.add(id);
    const noAviso =
      !porVer &&
      inteiro?.hidden === "cut" &&
      cabeNoAviso(inteiro.text, NO_AVISO_DO_TELEMOVEL) &&
      limparSegredos(inteiro.text) === inteiro.text;
    if (input.porVoz) aprovaveisPorVoz.add(id);
    if (input.chaveNasRegras !== null) {
      nasRegras.set(input.chaveNasRegras, id);
      if (nasRegras.size > MAX_FIOS) nasRegras.delete(nasRegras.keys().next().value!);
    }
    if (partilhado === null) {
      const pt = input.lingua === "pt";
      const quem =
        input.rotina === null
          ? input.nome
          : `${input.nome} (${pt ? "rotina" : "routine"} «${input.rotina}»)`;
      // The card in the chat still shows the request if the notice cannot be written.
      yield* publicarAviso(noticeId, {
        kind: "needsYou",
        title: `${quem} ${pt ? "quer" : "wants to"} ${fraseDaAcao(falta.capability, falta.target, input.lingua)}`,
        body: noAviso ? inteiro.text : input.descricao,
        // With nothing whole beside it, from this notice it can only be declined.
        ...(!porVer && (inteiro === null || noAviso)
          ? {}
          : {
              incomplete: true,
              ...(guardado && !porVer && inteiro !== null ? { hidden: inteiro.hidden } : {}),
            }),
        urgent: true,
        source:
          input.rotina === null ? { type: "rule" } : { type: "routine", routineName: input.rotina },
        target: { environmentId: ambiente, threadId },
        action: {
          type: "permission",
          requestId: id,
          assistantId,
          canAlways: false,
        },
        expiresAt,
        ...escolhaNoChat(
          input.noChat,
          input.lingua,
          ambiente === null && podeSempre({ ...falta, reason: input.reason }),
        ),
        ...(input.confirmar ? { confirm: true } : {}),
      }).pipe(
        Effect.provideService(JocaAvisos.JocaAvisos, avisos),
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not publish a permission notice", { cause }),
        ),
      );
    }
    yield* publicar;
    return noticeId;
  }, cadeado.withPermits(1));

  /** The request is shown on the assistant's machine, and the chat here waits for its answer. */
  const pedirACasa = Effect.fn("JocaPermissoes.pedirACasa")(function* (
    casa: EnvironmentId,
    pergunta: Extract<PerguntaACasa, { readonly op: "ask" }>,
  ): Effect.fn.Return<string | null, SemCasa> {
    const { request } = yield* perguntarACasa(casa, pergunta);
    if (request === null) return null;
    const milis = yield* agora;
    yield* esperas.juntar({
      casa,
      requestId: request.id,
      threadId: pergunta.threadId,
      descricao: pergunta.description,
      pedidoEm: milis,
      // It ends there first, and that is what is told; this is for when that machine never answers.
      ate: milis + JOCA_REG_PEDIDO_EXPIRY_MS + ESPERA_POR_CASA_MS,
    });
    return request.noticeId;
  });

  /**
   * «Travar tudo» pressed where the assistant lives also stops what needs no permission here. A
   * machine that does not answer changes nothing: it stays as it was last heard.
   */
  const paradosLonge = new Map<EnvironmentId, { readonly ate: number; readonly parado: boolean }>();
  const paradoLonge = Effect.fnUntraced(function* (casa: EnvironmentId, assistantId: AssistantId) {
    const milis = yield* agora;
    const antes = paradosLonge.get(casa);
    if (antes !== undefined && antes.ate > milis) return antes.parado;
    // Whoever comes meanwhile goes by what is known, instead of asking as well.
    paradosLonge.set(casa, { ate: milis + SEM_CASA_MS, parado: antes?.parado ?? false });
    const agoraLa = yield* perguntarACasa(casa, { op: "read", assistantId, contacts: [] }).pipe(
      Effect.map(({ suspended }) => suspended),
      Effect.timeout(SABER_SE_PAROU_MS),
      Effect.orElseSucceed(() => null),
    );
    const parado = agoraLa ?? antes?.parado ?? false;
    paradosLonge.set(casa, {
      ate: (yield* agora) + (agoraLa === null ? SEM_CASA_MS : COM_CASA_MS),
      parado,
    });
    return parado;
  });

  type ContextoDoFio = Effect.Success<ReturnType<typeof lerContexto>>;
  const paraLer = (
    { pastas, projeto, estrito, dados: osDados }: ContextoDoFio,
    visto: Visto | undefined,
  ) => ({
    nomesPorRef: visto?.nomes,
    pagina: visto?.pagina,
    pastas,
    projeto,
    estrito,
    dados: osDados,
    relogio,
  });

  /** What YOLO mode still asks about: a payment, what may be one, and the way to approve one. */
  const pedeEmYolo = (
    pedido: PedidoAoTravao,
    faltas: ReadonlyArray<Necessidade>,
    contexto: ContextoDoFio,
    visto: Visto | undefined,
  ): boolean =>
    faltas.some(({ capability, target }) => trancada(capability) || PEDE_EM_YOLO.test(target)) ||
    podePagar(pedido, paraLer(contexto, visto));

  type OpcoesDeAvaliar = NonNullable<Parameters<JocaPermissoes["Service"]["avaliar"]>[1]>;
  /**
   * A call of a chat in YOLO mode that no assistant answers for. Undefined: the mode does not speak
   * for it, and it goes on as in any other chat.
   */
  const lerEmYolo = Effect.fnUntraced(function* (
    pedido: PedidoAoTravao,
    { doDono, visto }: OpcoesDeAvaliar,
  ) {
    if (PERGUNTAM.has(pedido.ferramenta)) return undefined;
    const modo = yield* yolos.modo(pedido.threadId);
    if (modo.tipo === "nao") return undefined;
    // Without the GitHub rule's answer, whoever refuses the call in any other chat does it here too.
    const acao =
      doDono ??
      (yield* acaoNoGithub(pedido).pipe(Effect.orElseSucceed(() => "sem regra" as const)));
    if (acao === "sem regra") return undefined;
    const contexto = yield* lerContexto(pedido.threadId, null);
    if (doDono !== undefined) return { modo, acao, contexto, de: [], pede: false, muda: true };
    const lida = classificar(pedido, { ...paraLer(contexto, visto), estrito: undefined });
    const de = lida.tipo === "protegida" ? [] : lida.de.filter(({ livre }) => livre !== true);
    // What an assistant would be refused is left to whoever decides it in any other chat.
    const deOutros =
      lida.tipo === "protegida" ||
      de.some(({ target }) => target === "tools" || target === "browser:app") ||
      (vaiAPropriaApp(pedido, visto, yield* lerMoradas) && !soOlhaNoBrowser(pedido));
    // Nobody else would say that it pays as well.
    const pede = deOutros
      ? de.some(({ capability }) => trancada(capability)) ||
        podePagar(pedido, paraLer(contexto, visto))
      : pedeEmYolo(pedido, de, contexto, visto);
    if (deOutros && !pede) return undefined;
    // Publishes, deletes, sends or pays. The rest of what it reaches, only the provider asks about.
    const muda = pede || acao !== null || de.some(({ capability }) => capability !== "access");
    return pede && FERRAMENTAS_COM_APROVACAO_PROPRIA.has(pedido.ferramenta)
      ? undefined
      : { modo, acao, contexto, de, pede, muda };
  });

  /**
   * The mode is on, but this turn is not of whoever it was given by: the owner says once whether the
   * order counts. Null: that was said, or this is not what it is about.
   */
  const pelaOrdem = Effect.fnUntraced(function* (
    pedido: Pick<PedidoAoTravao, "threadId" | "superficie" | "ferramenta">,
    modo: ModoYolo,
    pagamento = false,
  ): Effect.fn.Return<VereditoDoTravao | null> {
    if (modo.tipo === "recusada") return { _tag: "Bloquear", motivo: MOTIVO_ORDEM_RECUSADA };
    if (modo.tipo !== "falta" || pagamento) return null;
    return yield* regrasDoOutroLado()?.pedirOrdem(pedido, modo.ordem) ?? Effect.succeed(null);
  });

  const correrEmYolo = Effect.fnUntraced(function* (
    pedido: PedidoAoTravao,
    {
      acao,
      contexto,
      de,
    }: Pick<NonNullable<Effect.Success<ReturnType<typeof lerEmYolo>>>, "acao" | "contexto" | "de">,
  ) {
    // Whatever is let through here has to pass Git's own hook too.
    yield* regraDoGithub()?.deixarPassar(pedido, acao?.passes ?? []) ?? Effect.void;
    const naSua = yield* lingua;
    const correu: ReadonlyArray<Pick<Necessidade, "capability" | "descricao">> = [
      ...(acao === null ? [] : [{ capability: acao.tipo, descricao: acao.descricao }]),
      // In a chat like this nobody would have asked about the rest, unless the provider did.
      ...de.filter(
        ({ capability }) => capability !== "access" || pedido.superficie === "fornecedor",
      ),
    ];
    for (const { capability, descricao } of correu) {
      yield* anotar({
        origem: { type: "chat", threadId: pedido.threadId, title: contexto.titulo.slice(0, 120) },
        assistantId: null,
        threadId: pedido.threadId,
        capability,
        acao: naLingua(descricao, naSua),
        result: "ok",
        detail: correuEmYolo(naSua),
      });
    }
  });

  /** What the app itself asks is to use a program or to run a repository's hooks, never a payment. */
  const passaPergunta: PassaPergunta = Effect.fnUntraced(function* (threadId, pergunta) {
    const modo = yield* yolos.modo(threadId);
    if (modo.tipo === "nao") return "pergunta";
    const daOrdem = yield* pelaOrdem({ threadId, superficie: "t3", ferramenta: "app" }, modo);
    if (daOrdem !== null) return daOrdem._tag === "Permitir" ? "sim" : "nao";
    if (modo.tipo !== "sim") return "pergunta";
    yield* anotar({
      origem: { type: "chat", threadId, title: "" },
      assistantId: null,
      threadId,
      capability: null,
      acao: pergunta.slice(0, 200),
      result: "ok",
      detail: correuEmYolo(yield* lingua),
    });
    return "sim";
  });
  yield* Effect.acquireRelease(
    Effect.sync(() => definirPassaPergunta(passaPergunta)),
    (tirar) => Effect.sync(tirar),
  );

  const passaEmYolo: JocaPermissoes["Service"]["passaEmYolo"] = Effect.fn(
    "JocaPermissoes.passaEmYolo",
  )(function* (pedido, { soPelaRegra = false } = {}) {
    const lido = yield* lerEmYolo(pedido, {});
    if (lido === undefined) return null;
    // Whatever the provider shows waits for a «yes», but nobody is asked about reading.
    if (lido.muda || !(soPelaRegra || soLe(pedido))) {
      const daOrdem = yield* pelaOrdem(pedido, lido.modo, lido.pede);
      if (daOrdem !== null) return daOrdem;
      if (lido.pede || lido.modo.tipo !== "sim") return null;
    }
    yield* correrEmYolo(pedido, lido);
    return { _tag: "Permitir" } as const;
  }, semResposta);

  /**
   * A chat no assistant answers for is asked for little here, and the provider asks the rest. In
   * YOLO mode this answers for the provider too, and asks about the payments nobody else looks at.
   */
  const noYoloSemAssistente = Effect.fnUntraced(function* (
    pedido: PedidoAoTravao,
    opcoes: OpcoesDeAvaliar,
  ) {
    const lido = yield* lerEmYolo(pedido, opcoes);
    if (lido === undefined) return FORA;
    const { modo, acao, de, pede, muda } = lido;
    const daOrdem = muda ? yield* pelaOrdem(pedido, modo, pede) : null;
    if (daOrdem !== null) return daOrdem;
    if (!pede && modo.tipo !== "sim") return FORA;
    if (!pede) {
      yield* correrEmYolo(pedido, lido);
      return aprovadoSe(pedido);
    }
    const doOutroLado = regrasDoOutroLado();
    if (doOutroLado === undefined) return FORA;
    const naSua = yield* lingua;
    const [primeira] = de;
    const capability = de.find((uma) => trancada(uma.capability))?.capability ?? "pay";
    const veredito = yield* doOutroLado.pedirSemDono(pedido, {
      tipo: tipoNoRegisto(capability),
      oQueFaz: fraseDaAcao(capability, "*", naSua),
      descricao: naLingua(primeira?.descricao ?? pedido.ferramenta, naSua),
      versoes: [
        ...(acao?.versoes ?? []),
        ...(opcoes.preso ?? []),
        ...de.flatMap(({ conteudos }) => conteudos ?? []),
      ],
      tambem: null,
      noChat: { everyTime: true },
      pedeEmYolo: true,
    });
    if (veredito._tag !== "Permitir") return veredito;
    yield* regraDoGithub()?.deixarPassar(pedido, acao?.passes ?? []) ?? Effect.void;
    return aprovadoSe(pedido);
  });

  const avaliar: JocaPermissoes["Service"]["avaliar"] = Effect.fn("JocaPermissoes.avaliar")(
    function* (pedido, opcoes = {}) {
      const autoridade = yield* assistentes.autoridadeDoFio(pedido.threadId);
      if (autoridade.tipo === "nenhuma") return yield* noYoloSemAssistente(pedido, opcoes);
      const { assistantId } = autoridade;
      const modo = yield* yolos.modo(pedido.threadId);
      let yolo = modo.tipo === "sim";
      let semMais: Avaliacao = yolo ? aprovadoSe(pedido) : PERMITIR;
      const naSua = yield* lingua;
      const ate = (yield* agora) + ESPERA_PELO_OUTRO_MS;
      // It waits before anything is looked at: what is read is still so when it is answered.
      const lerAgora = Effect.gen(function* () {
        for (let i = 0; i < VOLTAS; i += 1) yield* Effect.yieldNow;
        if ((yield* suspensoEm) !== null && !soLe(pedido)) return null;
        const contexto = yield* lerContexto(pedido.threadId, assistantId);
        if (opcoes.doDono !== undefined) {
          return { contexto, classificada: { tipo: "precisa", de: [] } as Classificada };
        }
        const milis = yield* agora;
        const ler = (presos: boolean, apoios: Set<string>) =>
          classificar(pedido, {
            nomesPorRef: opcoes.visto?.nomes,
            pagina: opcoes.visto?.pagina,
            pastas: contexto.pastas,
            projeto: contexto.projeto,
            estrito: contexto.estrito,
            dados: contexto.dados,
            relogio,
            emCurso: {
              presos,
              apoios,
              excluiu: (ficheiro) => emCurso.exclui.add(chaveDoFicheiro(ficheiro)),
            },
          });
        const mexe = ondePodeMexer(pedido, contexto.suas, emCurso.exclui);
        const ocupado = emCurso.apoiado(mexe);
        if (ocupado && milis < ate) return { espera: () => !emCurso.apoiado(mexe) };
        // A long one is not waited for: a file is reached right after the disk was looked at.
        const deUm = pastaDoFicheiro(pedido);
        if (emCurso.aLigar(deUm) && milis < ate) return { espera: () => !emCurso.aLigar(deUm) };
        // Of the others nobody says when they end, so they are held to how long each step takes.
        const diz =
          pedido.superficie === "claude" &&
          pedido.chamada !== undefined &&
          opcoes.soRecusar !== true &&
          (pedido.argumentos as { run_in_background?: unknown }).run_in_background !== true;
        const apoios = new Set<string>();
        let classificada = ler(diz, apoios);
        const outro = diz ? emCurso.mexido([...apoios]) : null;
        if (outro !== null) {
          const semPrender = ler(false, new Set());
          const pergunta =
            semPrender.tipo === "protegida" || semPrender.de.some(({ livre }) => livre !== true);
          if (pergunta && outro === "certo" && milis < ate) {
            return { espera: () => emCurso.mexido([...apoios]) !== "certo" };
          }
          classificada = semPrender;
        }
        // From here on, with nothing in between: whoever comes next sees it running.
        if (classificada.tipo === "precisa") {
          emCurso.comecou(pedido, { mexe, apoios: diz ? [...apoios, ...deUm] : [] });
          if (ocupado) {
            classificada = {
              ...classificada,
              de: unicas([...classificada.de, comOutroACorrer(pedido)]),
            };
          }
        }
        return { contexto, classificada, ocupado };
      }).pipe(vez.withPermits(1));
      let lido = yield* lerAgora;
      while (lido !== null && "espera" in lido) {
        const { espera } = lido;
        while (!espera() && (yield* agora) < ate) yield* Effect.sleep("50 millis");
        lido = yield* lerAgora;
      }
      if (lido === null) return bloquear(MOTIVO_SUSPENSO);
      const { contexto, classificada, ocupado = false } = lido;
      const milis = yield* agora;
      const momento = iso(milis);
      const rotina = autoridade.papel === "routine" ? contexto.titulo.slice(0, 80) : null;
      const origem: JocaLogOrigin =
        rotina === null
          ? { type: "chat", threadId: pedido.threadId, title: contexto.titulo.slice(0, 120) }
          : { type: "routine", routineId: null, name: rotina, threadId: pedido.threadId };
      const anotarAqui = (
        capability: JocaCapability | null,
        acao: string,
        result: "ok" | "blocked" | "asked",
        detail?: string,
      ) =>
        anotar({
          origem,
          assistantId,
          threadId: pedido.threadId,
          capability,
          acao: naLingua(acao, naSua),
          result,
          ...(detail === undefined ? {} : { detail }),
        });
      if (classificada.tipo === "protegida") {
        const motivo = classificada.motivo ?? MOTIVO_PROTEGIDO;
        yield* anotarAqui(null, classificada.descricao, "blocked", motivo);
        return bloquear(motivo);
      }
      const acao =
        opcoes.doDono ??
        (yield* acaoNoGithub(pedido).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("The GitHub rule did not answer; refusing the call", { cause }).pipe(
              Effect.as("sem regra" as const),
            ),
          ),
        ));
      if (acao === "sem regra") {
        yield* anotarAqui("publish", "GitHub", "blocked", MOTIVO_SEM_REGRA);
        return bloquear(MOTIVO_SEM_REGRA);
      }
      const doBrowser = classificada.de.some(({ target }) => target === "browser");
      const moradas = yield* lerMoradas;
      const naApp = doBrowser && vaiAPropriaApp(pedido, opcoes.visto, moradas);
      const asCegas = doBrowser && !naApp && carregaAsCegas(pedido, opcoes.visto, moradas);
      if (pedido.superficie === "t3") deixarNaApp(pedido.threadId, naApp);
      const precisas = (
        acao === null
          ? classificada.de
          : unicas([necessidadeDoDono(pedido, acao), ...classificada.de])
      )
        .map(comPasta)
        .map((uma) =>
          uma.target === "browser" && (naApp || pedido.superficie !== "t3")
            ? {
                ...uma,
                target: naApp
                  ? "browser:app"
                  : asCegas
                    ? "browser:press"
                    : soOlhaNoBrowser(pedido)
                      ? "browser:look"
                      : "browser:outside",
              }
            : uma,
        );
      if (precisas.length === 0) {
        const daCasa = autoridade.environmentId;
        return daCasa !== null &&
          assistantId !== null &&
          !soLe(pedido) &&
          (yield* paradoLonge(daCasa, assistantId))
          ? bloquear(MOTIVO_SUSPENSO)
          : autoridade.papel === "routine" && soLeNaRotina(pedido)
            ? ({ _tag: "Permitir", aprovada: true } satisfies Avaliacao)
            : semMais;
      }
      // Its permissions are on its own machine, which is asked now: without an answer nothing runs.
      const casa = assistantId === null ? null : autoridade.environmentId;
      const contactos = precisas.flatMap(({ capability, target, destinatarios }) =>
        capability === "send"
          ? [{ channel: target, hashes: destinatarios?.map(hashDoEndereco) ?? [] }]
          : [],
      );
      const lancador =
        yolo || casa === null || autoridade.papel === "routine"
          ? undefined
          : yield* yolos.lancadorEm(pedido.threadId, casa);
      const deCasa =
        casa === null || assistantId === null
          ? null
          : yield* perguntarACasa(casa, {
              op: "read",
              assistantId,
              threadId: pedido.threadId,
              contacts: contactos,
              ...(lancador === undefined ? {} : { launcherThreadId: lancador }),
            });
      if (deCasa?.yolo === true) {
        yolo = true;
        semMais = aprovadoSe(pedido);
      }
      if (deCasa?.suspended === true && !soLe(pedido)) return bloquear(MOTIVO_SUSPENSO);
      const permissoes =
        assistantId === null
          ? // Whichever it is, what one of them may never do is not asked about.
            (yield* permissoesDe()).filter(({ effect }) => effect === "deny")
          : (deCasa?.permissions ?? (yield* permissoesDe(assistantId)));
      const guardadas = ({ capability, target }: Necessidade) =>
        permissoes.filter((permissao) => {
          if (recusaDaConta(permissao, { capability, target })) return true;
          if (permissao.capability !== capability) return false;
          if (eDeFicheiros({ capability, target })) {
            const pasta = permissao.target.replace(/^files:/u, "");
            return permissao.effect === "deny"
              ? /^(?:\*|files)$/u.test(permissao.target) ||
                  (permissao.target !== pasta &&
                    (target === "files" || dentroDe(target.slice(6), pasta, true)))
              : // The whole computer was only ever given by the app of before.
                (permissao.target === "*" && permissao.source === "legacy" && casa === null) ||
                  (permissao.target !== pasta &&
                    !eDoSistema(pasta) &&
                    target !== "files" &&
                    dentroDe(target.slice(6), pasta, true));
          }
          return (
            mesmoAlvo(permissao.target, target) ||
            permissao.target === "*" ||
            // Allowed or refused for the whole vault counts for each site.
            (permissao.target === "vault" && target.startsWith("vault:")) ||
            (permissao.target === "browser" && target.startsWith("browser:"))
          );
        });
      const proibida = precisas.find((precisa) =>
        guardadas(precisa).some(({ effect }) => effect === "deny"),
      );
      if (proibida !== undefined) {
        const motivo = motivoNunca(proibida.capability, proibida.target);
        yield* anotarAqui(proibida.capability, proibida.descricao, "blocked", motivo);
        return bloquear(motivo);
      }
      if (yolo && opcoes.doDono !== undefined) {
        yield* regraDoGithub()?.deixarPassar(pedido, opcoes.doDono.passes ?? []) ?? Effect.void;
        if ((yield* suspensoEm) !== null) return bloquear(MOTIVO_SUSPENSO);
        yield* anotarAqui(opcoes.doDono.tipo, opcoes.doDono.descricao, "ok", correuEmYolo(naSua));
        return semMais;
      }
      // What the GitHub rule sends to the owner is asked here, in every chat of an assistant.
      if (opcoes.soRecusar === true && (acao === null || opcoes.doDono !== undefined)) {
        if (assistantId === null && opcoes.doDono === undefined) return bloquear(MOTIVO_ILEGIVEL);
        return ocupado ? bloquear(MOTIVO_OCUPADO) : FORA;
      }
      // Whatever is let through here has to pass Git's own hook too.
      const regra = regraDoGithub();
      // «Travar tudo» may have been pressed while this call was being read. The pass goes first:
      // pressed before, it is seen here; pressed after, the press itself drops the pass.
      const passar = Effect.fnUntraced(function* (deGuioes: AcaoParaODono["passes"] = []) {
        yield* regra?.deixarPassar(pedido, [...(acao?.passes ?? []), ...deGuioes]) ?? Effect.void;
        if (soLe(pedido) || (yield* suspensoEm) === null) return true;
        yield* regra?.esquecerPassesParados ?? Effect.void;
        return false;
      });
      /** What a «sim» is tied to besides the arguments. */
      const versoesCom = (conteudosDe: ReadonlyArray<Necessidade>) => [
        ...(acao?.versoes ?? []),
        ...(opcoes.preso ?? []),
        ...conteudosDe.flatMap(({ conteudos }) => conteudos ?? []),
        // The same call reaching another folder, by a link that changed since, is another request.
        // So is the same path in another task service, connected since.
        ...precisas.flatMap((uma) =>
          eDeFicheiros(uma) ||
          uma.target.startsWith(ALVO_DE_MUDAR) ||
          uma.target.startsWith("connection:")
            ? [`${uma.capability}:${uma.target}`]
            : [],
        ),
      ];
      const versoesSemDono = [
        ...versoesCom(precisas),
        ...precisas.map(({ capability, target }) => `${capability}:${target}`),
        "no known assistant",
      ];
      const comoNoGithub =
        acao === null ? null : chaveDoPedido(comoTerminal(pedido), acao.versoes ?? []);
      // A normal chat is not asked about what a script holds, so a «sim» there says nothing of it.
      const chaveNasRegras = precisas.some(({ conteudos }) => conteudos !== undefined)
        ? null
        : comoNoGithub;
      /** A «sim» of a normal chat was only for what the GitHub rule saw. */
      const gastarNasRegras = Effect.fnUntraced(function* (porAprovar: ReadonlyArray<Necessidade>) {
        const doOutroLado = regrasDoOutroLado();
        if (doOutroLado === undefined) return null;
        const soNoGithub = porAprovar.every(
          ({ capability, descricao }) => capability === acao?.tipo && descricao === acao.descricao,
        );
        return yield* doOutroLado.gastarSim(
          [
            chaveDoPedido(pedido, versoesSemDono),
            ...(soNoGithub && chaveNasRegras !== null ? [chaveNasRegras] : []),
          ],
          yield* ultimaParagem,
        );
      });

      const conhecida = (target: string, tarefaPorVer = false): boolean =>
        // Another command is at work on the same files, so what was read may already be another.
        !ocupado &&
        semRisco(
          target,
          pedido,
          {
            nomesPorRef: opcoes.visto?.nomes,
            pagina: opcoes.visto?.pagina,
            pastas: contexto.pastas,
            projeto: contexto.projeto,
            estrito: contexto.estrito,
            dados: contexto.dados,
            relogio,
          },
          // Read inside `semRisco` already: a program named there is looked at there.
          (uma) => uma.livre === true || soOEssencial(uma, (alvo) => alvo.startsWith("programs:")),
          tarefaPorVer,
        );
      const noChatDe = (de: ReadonlyArray<Necessidade>): JocaChatAlways =>
        // Given to the chat, not to a routine that runs in it.
        rotina !== null || escritaPorVer(pedido)
          ? { everyTime: true }
          : familiasDe(
              de,
              {
                pedido,
                pasta: contexto.pasta,
                casa: contexto.dados.casa,
                pagina: opcoes.visto?.pagina,
                semPerigo: (target) => conhecida(target, true),
              },
              contexto.titulo,
            );

      const aindaPede = (faltas: ReadonlyArray<Necessidade>) =>
        pedeEmYolo(pedido, faltas, contexto, opcoes.visto);
      const emYolo = Effect.fnUntraced(function* (
        faltas: ReadonlyArray<Necessidade>,
        deGuioes?: AcaoParaODono["passes"],
      ) {
        if (!(yield* passar(deGuioes))) return bloquear(MOTIVO_SUSPENSO);
        for (const { capability, descricao } of faltas) {
          yield* anotarAqui(capability, descricao, "ok", correuEmYolo(naSua));
        }
        return semMais;
      });

      if (assistantId === null) {
        const doOutroLado = regrasDoOutroLado();
        const semSim = precisas.filter(({ livre }) => livre !== true);
        // The owner said yes to who wrote, so it no longer matters which assistant that is.
        if (modo.tipo === "sim" && modo.confirmada && !aindaPede(semSim)) {
          return yield* emYolo(semSim);
        }
        if (
          doOutroLado === undefined ||
          !cabeAChamada(pedido) ||
          escritaPorVer(pedido) ||
          precisas.some(
            ({ capability, target, porVer, porDizer, cortada: porCortar }) =>
              trancada(capability) ||
              /^vault(?::|$)/u.test(target) ||
              porVer === true ||
              porDizer === true ||
              porCortar === true,
          )
        ) {
          const daOrdem = yield* pelaOrdem(pedido, modo, aindaPede(semSim));
          if (daOrdem !== null) return daOrdem;
          yield* anotarAqui(null, precisas[0]!.descricao, "blocked", MOTIVO_ILEGIVEL);
          return bloquear(MOTIVO_ILEGIVEL);
        }
        if (yolo && !aindaPede(semSim)) return yield* emYolo(semSim);
        const noChat = noChatDe(semSim);
        if (cobre(yield* noChats.de(pedido.threadId, null), noChat)) {
          return (yield* passar())
            ? ({ _tag: "Permitir", aprovada: true } satisfies Avaliacao)
            : bloquear(MOTIVO_SUSPENSO);
        }
        const chave = chaveDoPedido(pedido, versoesCom(precisas));
        const sim = (yield* gastarLicenca(pedido.threadId, chave, momento))
          ? "sim"
          : yield* gastarNasRegras(semSim);
        if (sim === "sim") {
          return (yield* passar())
            ? ({ _tag: "Permitir", aprovada: true } satisfies Avaliacao)
            : bloquear(MOTIVO_SUSPENSO);
        }
        if (sim !== null) {
          return { _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId: sim.noticeId } as const;
        }
        const pt = naSua === "pt";
        const [primeira] = precisas;
        const tipos = precisas.map(({ capability }) => tipoNoRegisto(capability));
        return yield* doOutroLado.pedirSemDono(pedido, {
          tipo: tipos.includes("delete") ? "delete" : (tipos.find((tipo) => tipo !== null) ?? null),
          oQueFaz: fraseDaAcao(primeira!.capability, primeira!.target, naSua),
          descricao: [
            pt
              ? "Não sei que assistente responde por este chat."
              : "It is not known which assistant answers for this chat.",
            ...antesDaAcao(naSua, {
              papel: "other",
              titulo: contexto.titulo,
              pasta: pastaDoComando(pedido, contexto.pasta),
              pastaDoChat: contexto.pasta,
              pastaDoAssistente: null,
              inteiro: true,
            }),
            [...new Set(precisas.map(({ descricao }) => naLingua(descricao, naSua)))].join(
              pt ? " Também: " : " Also: ",
            ),
          ].join(" "),
          versoes: versoesSemDono,
          tambem: chaveNasRegras,
          noChat,
          pedeEmYolo: aindaPede(semSim),
        });
      }

      const poucos = deCasa?.minimalApprovals ?? (yield* poucasAprovacoes);
      const faltas: Array<readonly [Necessidade, JocaPermissionRequest["reason"]]> = [];
      const usadas: Array<string> = [];
      for (const precisa of precisas) {
        if (precisa.livre === true || (poucos && soOEssencial(precisa, conhecida))) continue;
        if (trancada(precisa.capability)) {
          // The card payment asks by itself, with the amount and the device's signature.
          if (!FERRAMENTAS_COM_APROVACAO_PROPRIA.has(pedido.ferramenta)) {
            faltas.push([precisa, "purchase"]);
          }
          continue;
        }
        const dadas = !soUmaVez(precisa)
          ? guardadas(precisa)
          : eDeFicheiros(precisa) || TINHA_ANTES.test(precisa.target)
            ? guardadas(precisa).filter(
                ({ source }) => eDeFicheiros(precisa) || source === "legacy",
              )
            : [];
        if (dadas.length === 0 && !(poucos && precisa.capability === "send")) {
          faltas.push([precisa, "permission"]);
        } else if (
          precisa.capability === "send" &&
          !(deCasa === null
            ? yield* conhecidos(
                assistantId,
                precisa.target,
                precisa.destinatarios?.map(hashDoEndereco) ?? [],
              )
            : deCasa.known[contactos.findIndex(({ channel }) => channel === precisa.target)])
        ) {
          faltas.push([precisa, "new-contact"]);
        } else {
          usadas.push(...dadas.map(({ id }) => id));
        }
      }

      const anotarUso = Effect.gen(function* () {
        if (usadas.length > 0 && casa === null) {
          yield* sql`
            UPDATE assistant_permissions SET last_used_at = ${momento}
            WHERE permission_id IN ${sql.in(usadas)}
          `;
        }
        for (const { capability, descricao } of precisas) {
          if (capability !== "access") yield* anotarAqui(capability, descricao, "ok");
        }
      });
      const visto = opcoes.visto;
      const volta = sites.has(pedido.threadId)
        ? ((yield* threads.getThreadShell(pedido.threadId).pipe(Effect.orElseSucceed(() => null)))
            ?.activeRunId ?? null)
        : null;
      const valida =
        faltas.length === 1 &&
        faltas[0]![0].capability === "access" &&
        faltas[0]![0].target === "browser"
          ? valeNoSite(sites.get(pedido.threadId), pedido, visto, volta)
          : null;
      if (valida !== null) {
        faltas.length = 0;
        if (sites.get(pedido.threadId)?.entrar === true && !valida.entrar) {
          deixarEntrar(pedido.threadId, valida.origem);
        }
        sites.set(pedido.threadId, valida);
      }
      // Asked about anyway: what its script sends goes on the same card. Git's own hook still looks,
      // and asks about any other place or commit.
      const envio = yield* envioDosGuioes(
        pedido,
        faltas.flatMap(([um]) => um.corre ?? []),
      );
      const enviar = envio === null ? null : necessidadeDoDono(pedido, envio);
      const envioDito =
        enviar === null || guardadas(enviar).some(({ effect }) => effect === "deny") ? null : envio;
      if (enviar !== null && envioDito !== null) faltas.push([enviar, "permission"]);
      const [primeira] = faltas;
      if (primeira === undefined) {
        if (!(yield* passar())) return bloquear(MOTIVO_SUSPENSO);
        yield* anotarUso;
        return semMais;
      }
      const chave = chaveDoPedido(pedido, [
        ...versoesCom(faltas.map(([falta]) => falta)),
        ...(envioDito?.versoes ?? []),
      ]);
      // No «sim» would hold, so the person is not asked: the agent is told how to write it.
      const reescrever = faltas.some(([um]) => um.cortada === true)
        ? MOTIVO_CORTADO
        : faltas.some(([um]) => um.porDizer === true)
          ? MOTIVO_POR_DIZER
          : faltas.some(([um]) => um.porVer === true)
            ? MOTIVO_GUIAO_POR_VER
            : null;
      if (reescrever !== null) {
        const { capability, descricao } = primeira[0];
        yield* anotarAqui(capability, descricao, "blocked", reescrever);
        return bloquear(reescrever);
      }
      const asFaltas = faltas.map(([uma]) => uma);
      const pedeSempreEmYolo = aindaPede(asFaltas);
      if (yolo && !pedeSempreEmYolo) return yield* emYolo(asFaltas, envioDito?.passes);
      const noChat = noChatDe(asFaltas);
      if (
        cobre(
          casa === null ? yield* noChats.de(pedido.threadId, null) : (deCasa?.chat ?? []),
          noChat,
        )
      ) {
        if (!(yield* passar(envioDito?.passes))) return bloquear(MOTIVO_SUSPENSO);
        yield* anotarUso;
        return { _tag: "Permitir", aprovada: true } satisfies Avaliacao;
      }
      const gasta =
        casa === null
          ? yield* gastarLicenca(pedido.threadId, chave, momento)
          : (yield* perguntarACasa(casa, {
              op: "spend",
              assistantId,
              threadId: pedido.threadId,
              callKey: chave,
            })).spent;
      const noOutroLado = gasta ? null : yield* gastarNasRegras(faltas.map(([uma]) => uma));
      if (gasta || noOutroLado === "sim") {
        if (!(yield* passar(envioDito?.passes))) return bloquear(MOTIVO_SUSPENSO);
        const shell = yield* threads
          .getThreadShell(pedido.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        const licenca = licencaDe(pedido, visto, shell?.activeRunId ?? null);
        if (licenca !== null) {
          sites.delete(pedido.threadId);
          sites.set(pedido.threadId, licenca);
          if (sites.size > MAX_FIOS) sites.delete(sites.keys().next().value!);
        }
        yield* anotarUso;
        yield* publicar;
        return { _tag: "Permitir", aprovada: true } satisfies Avaliacao;
      }
      if (noOutroLado !== null) {
        return { _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId: noOutroLado.noticeId } as const;
      }
      const daOrdem = yield* pelaOrdem(pedido, modo, pedeSempreEmYolo);
      if (daOrdem !== null) return daOrdem;
      const [falta, reason] = primeira;
      // No card holds it: refused before any of it is cleaned for one.
      if (!cabeAChamada(pedido)) {
        yield* anotarAqui(falta.capability, falta.descricao, "blocked", MOTIVO_POR_LER);
        return bloquear(MOTIVO_POR_LER);
      }
      const lidoHa = milis - (lidosDeFora.get(pedido.threadId) ?? 0);
      const pt = naSua === "pt";
      const maxCurto = casa === null ? MAX_CURTO : MAX_CURTO_LONGE;
      const ficaSempre = casa === null && podeSempre({ ...falta, reason });
      const pastaDoSempre = ficaSempre && eDeFicheiros(falta) ? falta.target.slice(6) : null;
      const oQueVemAntes = (inteiro: boolean) =>
        [
          ...antesDaAcao(naSua, {
            papel: autoridade.papel,
            titulo: contexto.titulo,
            pasta: pastaDoComando(pedido, contexto.pasta),
            pastaDoChat: contexto.pasta,
            pastaDoAssistente: contexto.home,
            pastaDoSempre,
            projetoTodo: ficaSempre && /^programs:[^@]+@./u.test(falta.target),
            sempre: ficaSempre,
            oQueFica:
              ficaSempre && !eDeFicheiros(falta) && !falta.target.startsWith("programs:")
                ? `${fraseDaAcao(falta.capability, falta.target, naSua)}${
                    falta.capability !== "send"
                      ? ""
                      : pt
                        ? " a quem já aprovaste"
                        : " to people you already approved"
                  }`
                : null,
            inteiro,
          }),
          falta.capability !== "send"
            ? null
            : falta.destinatarios == null
              ? pt
                ? "Para: não consegui ver quem recebe."
                : "To: nobody can tell who gets it."
              : `${pt ? "Para" : "To"}: ${cortar(falta.destinatarios.join(", "), inteiro ? Number.POSITIVE_INFINITY : 120)}.`,
          // The person decides better knowing that someone else's text may be behind the request.
          lidoHa < DE_FORA_MS
            ? pt
              ? "Depois de ler conteúdo de fora."
              : "After reading content from outside."
            : null,
          ocupado
            ? pt
              ? "Outro pedido ainda está a trabalhar com estes ficheiros."
              : "Another request is still working with these files."
            : null,
          faltas.some(([um]) => um.guiao === true)
            ? pt
              ? "Este guião pode chamar outros ficheiros, que não foram vistos."
              : "This script can call other files, which were not seen."
            : null,
        ].filter((parte) => parte !== null);
      const antes = oQueVemAntes(false).map(limparSegredos);
      const entre = pt ? " Também: " : " Also: ";
      // A command that may hold a secret describes each thing it needs with all of itself, so it is
      // said once: the others are only named.
      const ditas = faltas.map(([outra]) => naLingua(outra.descricao, naSua));
      const nomes: Array<string> = [];
      const outras: Array<string> = [];
      for (const [indice, [outra]] of faltas.entries()) {
        if (indice === 0) continue;
        const nome = fraseDaAcao(outra.capability, outra.target, naSua);
        const dita = ditas[indice]!;
        if (ditas.indexOf(dita) < indice) nomes.push(nome);
        else outras.push(`${nome}: ${dita}`);
      }
      const [primeiraDita = ""] = ditas;
      // With something hidden, what it does goes on top, in plain words, and the command under it.
      const oQueFaz = fraseDaAcao(falta.capability, falta.target, naSua);
      const emCima =
        limparSegredos(primeiraDita) === primeiraDita
          ? ""
          : `${oQueFaz.charAt(0).toUpperCase()}${oQueFaz.slice(1)}.${
              nomes.length === 0 ? "" : `${entre}${nomes.join(", ")}.`
            }`;
      const emSeguida = [primeiraDita, ...(emCima === "" ? nomes : []), ...outras];
      const frases = emCima === "" ? emSeguida : [`${emCima}\n${primeiraDita}`, ...outras];
      const juntas = [
        ...antes,
        // Everything the «sim» lets through is on the card, each with its share of it.
        repartir(frases.map(limparSegredos), maxCurto - antes.join(" ").length - 1, entre),
      ].join(" ");
      const chamada = pedidoPorInteiro(
        pedido,
        [
          emSeguida.join(entre),
          ...(escritaPorVer(pedido)
            ? [
                pt
                  ? "O agente não disse o que vai escrever."
                  : "The agent did not say what it is going to write.",
              ]
            : []),
        ].join(". "),
        falta.descricao,
        emCima,
      );
      if (chamada === null) {
        yield* anotarAqui(falta.capability, falta.descricao, "blocked", MOTIVO_POR_LER);
        return bloquear(MOTIVO_POR_LER);
      }
      const antesInteiro = oQueVemAntes(true).join(" ");
      const tapado = chamada.tapado || limparSegredos(antesInteiro) !== antesInteiro;
      // The mark says, on the card and to the notice, that there is more than it shows.
      const descricao =
        juntas.length > maxCurto
          ? `${juntas.slice(0, maxCurto)} …`
          : juntas.includes("…") ||
              // Not what comes before it: a bot's name is no argument.
              (!tapado &&
                !temSinaisEscondidos(juntas) &&
                mostraAChamada(juntas.slice(antes.join(" ").length), pedido))
            ? juntas
            : `${juntas} …`;
      const inteiro = descricao.includes("…")
        ? {
            text: [...(antesInteiro === "" ? [] : [antesInteiro]), chamada.inteiro].join(" "),
            hidden: tapado ? ("masked" as const) : ("cut" as const),
          }
        : null;
      const confirmar = faltas.some(([outra]) => comConfirmacao(outra.capability).confirm === true);
      const hashes = falta.destinatarios?.map(hashDoEndereco) ?? null;
      // The assistant's machine puts the name of this one before it.
      if (casa !== null && inteiro !== null && inteiro.text.length > MAX_INTEIRO_LONGE) {
        yield* anotarAqui(falta.capability, falta.descricao, "blocked", MOTIVO_POR_LER);
        return bloquear(MOTIVO_POR_LER);
      }
      const noticeId =
        casa === null
          ? yield* pedir({
              threadId: pedido.threadId,
              ambiente: null,
              ferramenta: pedido.ferramenta,
              chave,
              chaveNasRegras,
              assistantId,
              nome: contexto.nome,
              rotina,
              lingua: naSua,
              falta,
              hashes,
              reason,
              descricao,
              inteiro,
              simChega: true,
              escritaPorVer: escritaPorVer(pedido),
              noChat,
              pedeEmYolo: pedeSempreEmYolo,
              confirmar,
              porVoz: aprovaPorVoz(
                pedido,
                faltas.map(([outra]) => outra),
                descricao,
                { antes, pasta: contexto.pasta },
              ),
            })
          : yield* pedirACasa(casa, {
              op: "ask",
              assistantId,
              threadId: pedido.threadId,
              callKey: chave,
              capability: falta.capability,
              target: falta.target,
              tool: pedido.ferramenta,
              reason,
              description: descricao,
              whole: inteiro,
              recipientHashes: hashes,
              routine: rotina,
              confirm: confirmar,
              onlyDecline: false,
              unseen: escritaPorVer(pedido),
              chatAlways: noChat,
              yoloAsks: pedeSempreEmYolo,
            });
      if (noticeId === "por ler") {
        yield* anotarAqui(falta.capability, falta.descricao, "blocked", MOTIVO_POR_LER);
        return bloquear(MOTIVO_POR_LER);
      }
      yield* anotarAqui(falta.capability, falta.descricao, "asked");
      return noticeId === null
        ? bloquear(MOTIVO_PEDIR)
        : ({ _tag: "Pedir", motivo: MOTIVO_PEDIR, noticeId } satisfies Avaliacao);
    },
    // What was refused or only asked about brought nothing in: a read counts once let through, or
    // left to whoever else decides it.
    (effect, pedido) =>
      effect.pipe(
        Effect.tap(({ _tag }) =>
          (_tag === "Permitir" || _tag === "Fora") && leDeFora(pedido)
            ? agora.pipe(
                Effect.map((milis) => {
                  lidosDeFora.delete(pedido.threadId);
                  lidosDeFora.set(pedido.threadId, milis);
                  if (lidosDeFora.size > MAX_FIOS) {
                    lidosDeFora.delete(lidosDeFora.keys().next().value!);
                  }
                }),
              )
            : Effect.void,
        ),
        Effect.catchTags({
          SqlError: (error) => semResposta(Effect.fail(error)),
          SchemaError: (error) => semResposta(Effect.fail(error)),
          SemCasa: ({ motivo }) =>
            Effect.logWarning("An assistant's own machine did not answer for its permissions", {
              threadId: pedido.threadId,
              motivo,
            }).pipe(Effect.as(bloquear(motivo))),
        }),
        // What was not let through never ran.
        Effect.onExit((saida) =>
          Exit.isSuccess(saida) && /^(?:Permitir|Fora)$/u.test(saida.value._tag)
            ? Effect.void
            : Effect.sync(() => emCurso.naoCorreu(pedido)),
        ),
      ),
  );

  const comandoAcabou = Effect.fn("JocaPermissoes.comandoAcabou")(
    (chamada: string, continua: boolean) => Effect.sync(() => emCurso.acabou(chamada, continua)),
  );
  const comandoParou = Effect.fn("JocaPermissoes.comandoParou")((quem: string, daMae?: boolean) =>
    Effect.sync(() => emCurso.parou(quem, daMae)),
  );
  const voltaAcabou = Effect.fn("JocaPermissoes.voltaAcabou")(
    (threadId: ThreadId, quando: number) =>
      Effect.sync(() => emCurso.voltaAcabou(threadId, quando)),
  );
  const outroFornecedorComecou: JocaPermissoes["Service"]["outroFornecedorComecou"] = Effect.fn(
    "JocaPermissoes.outroFornecedorComecou",
  )(function* (threadId, assistantId) {
    const lugares = lugaresDoChat((yield* lerContexto(threadId, assistantId)).suas);
    emCurso.outroFornecedor(threadId, lugares);
    return emCurso.apoiado(lugares);
  }, semResposta);

  const ler: JocaPermissoes["Service"]["ler"] = Effect.fn("JocaPermissoes.ler")(
    function* (assistantId) {
      const momento = iso(yield* agora);
      const permissions = yield* permissoesDe(assistantId);
      const requests = yield* sql`
        SELECT ${colunasDoPedido} FROM assistant_permission_requests
        WHERE state = 'open' AND expires_at > ${momento} AND ${
          assistantId === undefined ? sql`1 = 1` : sql`assistant_id = ${assistantId}`
        }
        ORDER BY created_at, request_id
      `.pipe(Effect.flatMap(decodeRequests));
      const escondidos = yield* inteiros.escondidos;
      const naSua = yield* lingua;
      return {
        permissions,
        requests: requests.map((linha) => ({
          ...paraFora(linha, escondidos, naSua),
          byVoice: aprovaveisPorVoz.has(linha.id),
          ...(simNaoChega.has(linha.id) ? { onlyDecline: true } : {}),
        })),
        ...(assistantId === undefined
          ? { chats: yield* todosOsChats(naSua), yolo: yield* lerYolo }
          : {}),
      };
    },
    (effect) => effect.pipe(NodeSqliteClient.readOnly, semResposta),
  );

  const mudancas: JocaPermissoes["Service"]["mudancas"] = (assistantId) =>
    Stream.unwrap(
      Effect.map(PubSub.subscribe(changes), (subscription) =>
        // Subscribed before the first read, so a change in between is not lost.
        Stream.concat(Stream.succeed(undefined), Stream.fromSubscription(subscription)).pipe(
          Stream.mapEffect(() => ler(assistantId)),
        ),
      ),
    );

  const avisarFio = Effect.fn("JocaPermissoes.avisarFio")(function* (
    threadId: ThreadId,
    texto: string,
  ) {
    const id = `joca-permissoes:${yield* novoId}`;
    yield* dizerAoFio(Option.some(sql), threads, { threadId, id, texto });
  });

  /** A shared notice moves on to the next open request, or closes with the last one. */
  const atualizarAviso = Effect.fn("JocaPermissoes.atualizarAviso")(
    function* (noticeId: string, status: "approved" | "declined" | "expired") {
      const [proximo] = yield* sql`
        SELECT ${colunasDoPedido} FROM assistant_permission_requests
        WHERE notice_id = ${noticeId} AND state = 'open'
        ORDER BY created_at, request_id LIMIT 1
      `.pipe(Effect.flatMap(decodeRequests));
      const hidden =
        proximo === undefined || porVerNoAviso.has(proximo.id)
          ? undefined
          : (yield* inteiros.escondidos).get(proximo.id);
      const naSua = yield* lingua;
      yield* avisos.atualizar(
        noticeId,
        ({ hidden: _, incomplete: __, chatAlways: ___, everyTime: ____, ...aviso }) =>
          proximo === undefined
            ? { ...aviso, status }
            : {
                ...aviso,
                status: "open",
                ...textoDoAviso(proximo.description, hidden),
                ...(proximo.description.includes("…") || porVerNoAviso.has(proximo.id)
                  ? { incomplete: true }
                  : {}),
                confirm: comConfirmacao(proximo.capability).confirm,
                target: { environmentId: proximo.threadEnvironmentId, threadId: proximo.threadId },
                action: {
                  type: "permission",
                  requestId: proximo.id,
                  assistantId: proximo.assistantId,
                  canAlways: false,
                },
                expiresAt: proximo.expiresAt,
                ...escolhaNoChat(
                  noChatDoPedido(proximo),
                  naSua,
                  proximo.threadEnvironmentId === null && podeSempre(proximo),
                ),
              },
      );
    },
    (effect, noticeId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not update a permission notice", { noticeId, cause }),
        ),
      ),
  );

  const guardarPermissao = Effect.fnUntraced(function* (input: {
    readonly assistantId: AssistantId;
    readonly capability: JocaCapability;
    readonly target: string;
    readonly effect: "allow" | "deny";
    readonly source: "request" | "settings";
    readonly requestId: string | null;
    readonly by: string;
    readonly momento: string;
  }) {
    yield* retirarPermissao(input);
    yield* sql`
      INSERT INTO assistant_permissions (
        permission_id, assistant_id, capability, target, effect, source, request_id, granted_by,
        granted_at
      ) VALUES (
        ${yield* novoId}, ${input.assistantId}, ${input.capability}, ${input.target},
        ${input.effect}, ${input.source}, ${input.requestId}, ${input.by}, ${input.momento}
      )
    `;
  });

  const retirarPermissao = (input: {
    readonly assistantId: AssistantId;
    readonly capability: JocaCapability;
    readonly target: string;
    readonly by: string;
    readonly momento: string;
  }) => sql`
    UPDATE assistant_permissions SET revoked_by = ${input.by}, revoked_at = ${input.momento}
    WHERE assistant_id = ${input.assistantId} AND capability = ${input.capability}
      AND target = ${input.target} AND revoked_at IS NULL
  `;

  const guardarContactos = (pedido: RequestRow, momento: string) =>
    Effect.forEach(
      pedido.contactHashes ?? [],
      (hash) => sql`
        INSERT INTO assistant_contacts (assistant_id, channel, address_hash, first_approved_at)
        VALUES (${pedido.assistantId}, ${pedido.target}, ${hash}, ${momento})
        ON CONFLICT DO NOTHING
      `,
      { discard: true },
    );

  /** The open requests of a chat that all it is allowed now covers are answered with it. */
  const libertarNoChat = Effect.fnUntraced(function* (
    threadId: ThreadId,
    ambiente: EnvironmentId | null,
    by: string,
    momento: string,
  ) {
    const dadas = yield* noChats.de(threadId, ambiente);
    const abertos = yield* sql`
      SELECT ${colunasDoPedido} FROM assistant_permission_requests
      WHERE thread_id = ${threadId} AND thread_environment_id IS ${ambiente}
        AND state = 'open' AND expires_at > ${momento}
    `.pipe(Effect.flatMap(decodeRequests));
    const libertos = abertos.filter((aberto) => {
      const noChat = noChatDoPedido(aberto);
      return noChat !== null && !simNaoChega.has(aberto.id) && cobre(dadas, noChat);
    });
    for (const { id } of libertos) {
      yield* sql`
        UPDATE assistant_permission_requests
        SET state = 'used', decision = 'always', decided_by = ${by}, decided_at = ${momento}
        WHERE request_id = ${id}
      `;
    }
    return libertos;
  });

  const decidirNaBase = Effect.fnUntraced(function* (
    input: Parameters<JocaPermissoes["Service"]["decidir"]>[0],
    momento: string,
    expiraEm: string,
  ) {
    const { requestId, decision, by } = input;
    const [atual] = yield* sql`
      SELECT ${colunasDoPedido} FROM assistant_permission_requests WHERE request_id = ${requestId}
    `.pipe(Effect.flatMap(decodeRequests));
    if (atual === undefined) {
      return yield* new JocaPermissionError({
        reason: "not-found",
        detail: "This request does not exist.",
      });
    }
    if (decision === "always" && (input.porVoz === true || input.lidoNoAviso !== undefined)) {
      return yield* new JocaPermissionError({
        reason: "invalid",
        detail:
          (yield* lingua) === "pt"
            ? "Daqui só se aprova desta vez. Para sempre, responde no chat."
            : "From here it can only be approved this once. To allow it from now on, answer in the chat.",
      });
    }
    // The mark is what says that the card leaves something out. One already answered has nothing
    // left to read, and is refused as answered below.
    if (
      atual.state === "open" &&
      decision !== "decline" &&
      atual.description.includes("…") &&
      input.lidoNoAviso !== true
    ) {
      // Not kept, or lost since: nobody could have read all of it.
      if (!(yield* inteiros.escondidos).has(requestId)) {
        return yield* new JocaPermissionError({
          reason: "invalid",
          detail: soSeRecusa(yield* lingua),
        });
      }
      if (!(yield* inteiros.provado(requestId, input.aparelho, input.proof))) {
        return yield* new JocaPermissionError({
          reason: "invalid",
          detail: semProvaDeLeitura(yield* lingua),
        });
      }
    }
    if (atual.state === "open" && decision !== "decline" && simNaoChega.has(requestId)) {
      return yield* new JocaPermissionError({
        reason: "invalid",
        detail:
          (yield* lingua) === "pt"
            ? "Um «sim» não chega para isto correr: o assistente tem de o pedir de outra forma."
            : "A “yes” is not enough for this to run: the assistant has to ask for it another way.",
      });
    }
    if (decision === "always" && (atual.threadEnvironmentId !== null || !podeSempre(atual))) {
      return yield* new JocaPermissionError({
        reason: "invalid",
        detail: "This can only be allowed one time.",
      });
    }
    const noChat = decision === "chat" ? noChatDoPedido(atual) : null;
    if (decision === "chat" && (noChat === null || !("families" in noChat))) {
      return yield* new JocaPermissionError({
        reason: "invalid",
        detail: (yield* lingua) === "pt" ? "Isto pede-se sempre." : "This is asked for every time.",
      });
    }
    const [mudado] = yield* sql`
      UPDATE assistant_permission_requests
      SET state = ${decision === "decline" ? "declined" : decision === "once" ? "approved" : "used"},
        decision = ${decision === "decline" ? null : decision === "once" ? "once" : "always"}, decided_by = ${by},
        decided_at = ${momento},
        expires_at = ${decision === "once" ? expiraEm : atual.expiresAt}
      WHERE request_id = ${requestId} AND state = 'open' AND expires_at > ${momento}
      RETURNING ${colunasDoPedido}
    `.pipe(Effect.flatMap(decodeRequests));
    if (mudado === undefined) {
      return yield* new JocaPermissionError({
        reason: "conflict",
        detail: "This request was already answered.",
      });
    }
    if (decision === "decline") return { pedido: mudado, libertos: [] };
    if (noChat !== null && "families" in noChat) {
      const { threadId, threadEnvironmentId: ambiente } = mudado;
      yield* guardarContactos(mudado, momento);
      yield* noChats.guardar({
        threadId,
        ambiente,
        chat: noChat.chat,
        familias: noChat.families,
        by,
        momento,
      });
      return { pedido: mudado, libertos: yield* libertarNoChat(threadId, ambiente, by, momento) };
    }
    // Out loud or from a notice it is for this once: it leaves nothing that stops the next one asking.
    if (input.porVoz === true || input.lidoNoAviso !== undefined) {
      return { pedido: mudado, libertos: [] };
    }
    yield* guardarContactos(mudado, momento);
    // A preview is asked about the first time in each project, however it was allowed.
    const primeiraVez =
      mudado.threadEnvironmentId === null &&
      mudado.capability === "publish" &&
      mudado.target.startsWith("preview:");
    if (decision === "once" && !primeiraVez) return { pedido: mudado, libertos: [] };
    yield* guardarPermissao({
      assistantId: mudado.assistantId,
      capability: mudado.capability,
      target: mudado.target,
      effect: "allow",
      source: "request",
      requestId,
      by,
      momento,
    });
    if (decision === "once") return { pedido: mudado, libertos: [] };
    const iguais = yield* sql`
      SELECT ${colunasDoPedido} FROM assistant_permission_requests
      WHERE assistant_id = ${mudado.assistantId} AND capability = ${mudado.capability}
        AND target = ${mudado.target} AND state = 'open' AND expires_at > ${momento}
        AND thread_environment_id IS NULL
    `.pipe(Effect.flatMap(decodeRequests));
    const libertos: Array<RequestRow> = [];
    for (const igual of iguais) {
      // «Always» is for the channel; each person who never got a message is still asked about.
      if (
        igual.capability === "send" &&
        !(yield* conhecidos(igual.assistantId, igual.target, igual.contactHashes ?? []))
      ) {
        yield* sql`
          UPDATE assistant_permission_requests SET reason = 'new-contact'
          WHERE request_id = ${igual.id}
        `;
        continue;
      }
      yield* sql`
        UPDATE assistant_permission_requests
        SET state = 'used', decision = 'always', decided_by = ${by}, decided_at = ${momento}
        WHERE request_id = ${igual.id}
      `;
      libertos.push(igual);
    }
    return { pedido: mudado, libertos };
  });

  const decidir: JocaPermissoes["Service"]["decidir"] = Effect.fn("JocaPermissoes.decidir")(
    function* (input) {
      const milis = yield* agora;
      const { decision } = input;
      const { pedido, libertos } = yield* cadeado.withPermits(1)(
        Effect.gen(function* () {
          // Under the lock: «Travar tudo» takes back every «sim» still to spend, this one included.
          if (decision !== "decline" && (yield* suspensoEm) !== null) {
            return yield* new JocaPermissionError({
              reason: "conflict",
              detail: "Everything is stopped. Resume the assistants first.",
            });
          }
          return yield* sql.withTransaction(
            decidirNaBase(input, iso(milis), iso(milis + JOCA_REG_PEDIDO_EXPIRY_MS)),
          );
        }),
      );
      const estado = decision === "decline" ? "declined" : "approved";
      const pt = (yield* lingua) === "pt";
      yield* anotar({
        origem: { type: "owner" },
        assistantId: pedido.assistantId,
        threadId: pedido.threadId,
        capability: pedido.capability,
        acao: pedido.description,
        result: estado,
        ...(decision === "chat"
          ? { detail: pt ? "Sempre neste chat." : "Always in this chat." }
          : decision === "always"
            ? { detail: pt ? "Para sempre." : "From now on." }
            : input.porVoz
              ? { detail: pt ? "Por voz." : "By voice." }
              : {}),
      });
      const todos = [pedido, ...libertos];
      for (const noticeId of new Set(todos.map((item) => item.noticeId))) {
        if (noticeId !== null) yield* atualizarAviso(noticeId, estado);
      }
      if (decision === "chat" && pedido.threadEnvironmentId === null) {
        yield* (
          regrasDoOutroLado()?.libertar(
            pedido.threadId,
            yield* noChats.de(pedido.threadId, null),
          ) ?? Effect.void
        );
      }
      const respondido = paraFora(pedido, new Map(), yield* lingua);
      yield* inteiros.esquecer(todos.map(({ id }) => id));
      yield* publicar;
      yield* Effect.forEach(
        // A chat on another machine hears it there, see `verRespostas`.
        todos.filter(({ threadEnvironmentId }) => threadEnvironmentId === null),
        (item) =>
          avisarFio(
            item.threadId,
            decision === "decline"
              ? dizerQueRecusou(item.description)
              : decision === "once"
                ? dizerQueAprovou(item.description)
                : decision === "chat"
                  ? dizerQuePermitiuNoChat(item.description)
                  : `[Joca Studio] A pessoa aprovou para sempre: ${item.description} Repete agora a chamada e continua.`,
          ),
        { discard: true },
      );
      return respondido;
    },
    (effect) =>
      effect.pipe(
        Effect.catchTags({
          SqlError: (error) => semResposta(Effect.fail(error)),
          SchemaError: (error) => semResposta(Effect.fail(error)),
        }),
      ),
  );

  const daBase = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.mapError(effect, (error) =>
      eErroDePermissao(error)
        ? error
        : new JocaPermissionError({ reason: "io", detail: "Could not read the permissions." }),
    );

  const permitirNoChat: JocaPermissoes["Service"]["permitirNoChat"] = Effect.fn(
    "JocaPermissoes.permitirNoChat",
  )(function* ({ threadId, noChat, by }) {
    if (!("families" in noChat) || !noChat.families.every(familiaValida)) {
      return yield* new JocaPermissionError({
        reason: "invalid",
        detail: "This is asked for every time.",
      });
    }
    const momento = iso(yield* agora);
    const libertos = yield* cadeado.withPermits(1)(
      sql.withTransaction(
        noChats
          .guardar({
            threadId,
            ambiente: null,
            chat: noChat.chat,
            familias: noChat.families,
            by,
            momento,
          })
          .pipe(Effect.andThen(libertarNoChat(threadId, null, by, momento))),
      ),
    );
    for (const noticeId of new Set(libertos.map((item) => item.noticeId))) {
      if (noticeId !== null) yield* atualizarAviso(noticeId, "approved");
    }
    yield* inteiros.esquecer(libertos.map(({ id }) => id));
    yield* publicar;
    for (const { description } of libertos) {
      yield* avisarFio(threadId, dizerQuePermitiuNoChat(description));
    }
    yield* (
      regrasDoOutroLado()?.libertar(threadId, yield* noChats.de(threadId, null)) ?? Effect.void
    );
  }, daBase);

  const cobreNoChat: JocaPermissoes["Service"]["cobreNoChat"] = Effect.fn(
    "JocaPermissoes.cobreNoChat",
  )(function* (threadId, noChat) {
    return cobre(yield* noChats.de(threadId, null), noChat);
  }, daBase);

  const lerYolo = Effect.gen(function* () {
    const ligados = yield* yolos.ligados;
    return { threadIds: ligados.map(({ threadId }) => threadId), known: yield* yolos.visto };
  });

  /** All that chats run without asking: each one in YOLO mode, and then each «always». */
  const todosOsChats = Effect.fnUntraced(function* (naSua: Lingua) {
    const ligados = (yield* yolos.ligados).map(({ threadId, chat, em }): JocaChatPermission => ({
      id: `${DO_YOLO}${threadId}`,
      threadId,
      threadEnvironmentId: null,
      chat,
      phrase: fraseDoYolo(naSua),
      grantedAt: em,
    }));
    return [...ligados, ...(yield* noChats.todas(naSua))];
  });

  /** Those of `abertos` that YOLO mode answers. Whoever repeats the call has it read again. */
  const responderEmYolo = Effect.fnUntraced(function* (
    abertos: ReadonlyArray<RequestRow>,
    by: string,
    momento: string,
  ) {
    const libertos = abertos.filter(
      ({ id, capability, target, yoloAsks }) =>
        !simNaoChega.has(id) &&
        !trancada(capability) &&
        !PEDE_EM_YOLO.test(target) &&
        // One nobody looked into may be a payment.
        (yoloAsks === null ? capability !== "access" : yoloAsks === 0),
    );
    if (libertos.length === 0) return libertos;
    const ids = libertos.map(({ id }) => id);
    yield* sql`
      UPDATE assistant_permission_requests
      SET state = 'used', decision = 'always', decided_by = ${by}, decided_at = ${momento}
      WHERE state = 'open' AND request_id IN ${sql.in(ids)}
    `;
    for (const noticeId of new Set(libertos.map((item) => item.noticeId))) {
      if (noticeId !== null) yield* atualizarAviso(noticeId, "approved");
    }
    yield* inteiros.esquecer(ids);
    return libertos;
  });

  /** The requests that wait where the assistant lives. A machine from before keeps them open. */
  const libertarNaCasa = Effect.fnUntraced(function* () {
    const naCasa = new Map(
      (yield* esperas.todas).map((uma) => [`${uma.casa}\n${uma.threadId}`, uma] as const),
    );
    for (const { casa, threadId } of naCasa.values()) {
      if (!(yield* yolos.em(threadId))) continue;
      const autoridade = yield* assistentes.autoridadeDoFio(threadId);
      if (autoridade.tipo === "nenhuma" || autoridade.assistantId === null) continue;
      yield* perguntarACasa(casa, {
        op: "release",
        assistantId: autoridade.assistantId,
        threadId,
      }).pipe(Effect.ignore);
    }
  });

  const definirYolo: JocaPermissoes["Service"]["definirYolo"] = Effect.fn(
    "JocaPermissoes.definirYolo",
  )(function* ({ threadId, on, by }) {
    if (on && isRuntimeModeAbove("full-access", settings.managedPolicy?.limits?.maxRuntimeMode)) {
      return yield* new JocaPermissionError({
        reason: "forbidden",
        detail: `${settings.managedPolicy?.organization} limits what chats may do without asking.`,
      });
    }
    const momento = iso(yield* agora);
    const mudada = yield* yolos.mudar({ threadId, ligar: on, by, momento });
    if (mudada === undefined) {
      return yield* new JocaPermissionError({
        reason: "not-found",
        detail: `Chat ${threadId} does not exist.`,
      });
    }
    if (mudada.mudou) {
      const pt = (yield* lingua) === "pt";
      yield* anotar({
        origem: { type: "owner" },
        assistantId: null,
        threadId,
        capability: null,
        acao: on
          ? `${pt ? "Ligar o modo YOLO em" : "Turn YOLO mode on in"} «${mudada.titulo}»`
          : `${pt ? "Desligar o modo YOLO em" : "Turn YOLO mode off in"} «${mudada.titulo}»`,
        result: "ok",
      });
      // Its bots and subagents are in it too, so every chat that waits is looked at.
      if (on && (yield* suspensoEm) === null) {
        const abertos = yield* sql`
          SELECT ${colunasDoPedido} FROM assistant_permission_requests
          WHERE thread_environment_id IS NULL AND state = 'open' AND expires_at > ${momento}
        `.pipe(Effect.flatMap(decodeRequests));
        const nele = yield* Effect.filter(abertos, (aberto) => yolos.em(aberto.threadId));
        const libertos = yield* cadeado.withPermits(1)(responderEmYolo(nele, by, momento));
        for (const { threadId: doPedido, description } of libertos) {
          yield* avisarFio(doPedido, dizerQueLigouYolo(description));
        }
        yield* regrasDoOutroLado()?.libertarEmYolo ?? Effect.void;
        yield* PubSub.publish(yoloLigado, undefined);
        yield* libertarNaCasa().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not answer what waits on another machine", { cause }),
          ),
          Effect.forkIn(scope),
        );
      }
      yield* publicar;
    }
    return yield* lerYolo;
  }, daBase);

  const descreverOrdem: JocaPermissoes["Service"]["descreverOrdem"] = (ordem) =>
    yolos.ordens.descrever(ordem).pipe(semResposta);

  const responderOrdem: JocaPermissoes["Service"]["responderOrdem"] = Effect.fn(
    "JocaPermissoes.responderOrdem",
  )(function* (ordem, confirmada) {
    yield* yolos.ordens.responder(ordem, confirmada, iso(yield* agora));
    // What a provider already shows in that chat is looked at again.
    if (confirmada) yield* PubSub.publish(yoloLigado, undefined);
  }, daBase);

  const retirarNoChat: JocaPermissoes["Service"]["retirarNoChat"] = Effect.fn(
    "JocaPermissoes.retirarNoChat",
  )(function* (id) {
    const naSua = yield* lingua;
    if (id.startsWith(DO_YOLO)) {
      const threadId = ThreadId.make(id.slice(DO_YOLO.length));
      yield* definirYolo({ threadId, on: false, by: "owner" });
      return yield* todosOsChats(naSua);
    }
    const retirada = yield* noChats.retirar(id);
    if (retirada !== undefined) {
      yield* anotar({
        origem: { type: "owner" },
        assistantId: null,
        threadId: retirada.threadId,
        capability: null,
        acao: `${naSua === "pt" ? "Volta a pedir" : "Asks again"}: ${frasesDe([retirada], naSua)}`,
        result: "ok",
      });
      yield* publicar;
    }
    return yield* todosOsChats(naSua);
  }, daBase);

  const noChatDaChamada: JocaPermissoes["Service"]["noChatDaChamada"] = Effect.fn(
    "JocaPermissoes.noChatDaChamada",
  )(function* (pedido, visto) {
    const { dados, home, pasta, pastas, projeto, titulo } = yield* lerContexto(
      pedido.threadId,
      null,
    );
    const onde = {
      nomesPorRef: visto?.nomes,
      pagina: visto?.pagina,
      pastas,
      projeto,
      estrito: undefined,
      dados,
      relogio,
    };
    const lida = classificar(pedido, onde);
    const faltas = lida.tipo === "precisa" ? lida.de.filter(({ livre }) => livre !== true) : [];
    return faltas.length === 0 || escritaPorVer(pedido) || !cabeAChamada(pedido)
      ? { everyTime: true as const }
      : familiasDe(
          faltas,
          {
            pedido,
            pasta: pasta ?? home,
            casa: dados.casa,
            pagina: visto?.pagina,
            semPerigo: (target) =>
              semRisco(
                target,
                pedido,
                onde,
                (uma) =>
                  uma.livre === true || soOEssencial(uma, (alvo) => alvo.startsWith("programs:")),
                true,
              ),
          },
          titulo,
        );
  }, daBase);

  const decidirPorVoz: JocaPermissoes["Service"]["decidirPorVoz"] = Effect.fn(
    "JocaPermissoes.decidirPorVoz",
  )(
    function* ({ requestId, decision, threadId, by }) {
      const [pedido] = yield* sql`
        SELECT ${colunasDoPedido} FROM assistant_permission_requests WHERE request_id = ${requestId}
      `.pipe(Effect.flatMap(decodeRequests));
      if (
        pedido !== undefined &&
        (pedido.threadId !== threadId || pedido.threadEnvironmentId !== null)
      ) {
        return yield* new JocaPermissionError({
          reason: "forbidden",
          detail: "This request was not made in this chat.",
        });
      }
      if (decision === "once" && !aprovaveisPorVoz.has(requestId)) {
        return yield* new JocaPermissionError({
          reason: "forbidden",
          detail: "This one is confirmed on the screen.",
        });
      }
      return yield* decidir({ requestId, decision, by, porVoz: true });
    },
    (effect) =>
      effect.pipe(
        Effect.catchTags({
          SqlError: (error) => semResposta(Effect.fail(error)),
          SchemaError: (error) => semResposta(Effect.fail(error)),
        }),
      ),
  );

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      registarDecisor("permission", ({ aviso, decision, scope, proof, aparelho }) =>
        aviso.action?.type !== "permission"
          ? Effect.fail(new JocaRoutineError({ reason: "invalid", detail: "Not a permission." }))
          : decidir({
              requestId: aviso.action.requestId,
              decision: decision === "decline" ? "decline" : scope,
              ...(proof === undefined ? {} : { proof }),
              aparelho,
              lidoNoAviso: aviso.incomplete !== true && aviso.hidden === undefined,
              by: "owner",
            }).pipe(
              Effect.asVoid,
              Effect.mapError(
                ({ reason, detail }) =>
                  new JocaRoutineError({
                    reason: reason === "forbidden" ? "invalid" : reason,
                    detail,
                  }),
              ),
            ),
      ),
    ),
    (tirar) => Effect.sync(tirar),
  );

  /** The task service was disconnected: what was asked, or said «yes» to, for it ends now. */
  const anular = Effect.fn("JocaPermissoes.anular")(function* (alvos: ReadonlyArray<string>) {
    const linhas = yield* cadeado.withPermits(1)(
      sql`
        UPDATE assistant_permission_requests SET state = 'expired'
        WHERE state IN ('open', 'approved') AND target IN ${sql.in(alvos)}
        RETURNING ${colunasDoPedido}, decided_at AS "decidedAt"
      `.pipe(Effect.flatMap(decodeRequestsDecididos)),
    );
    if (linhas.length === 0) return;
    for (const pedido of linhas) {
      yield* anotar({
        origem: { type: "system" },
        assistantId: pedido.assistantId,
        threadId: pedido.threadId,
        capability: pedido.capability,
        acao: pedido.description,
        result: "expired",
      });
    }
    const semDecisao = linhas.filter(({ decidedAt }) => decidedAt === null);
    for (const noticeId of new Set(semDecisao.map((pedido) => pedido.noticeId))) {
      if (noticeId !== null) yield* atualizarAviso(noticeId, "expired");
    }
    yield* inteiros.esquecer(linhas.map(({ id }) => id));
    yield* publicar;
    for (const pedido of semDecisao) {
      if (pedido.threadEnvironmentId !== null) continue;
      yield* avisarFio(
        pedido.threadId,
        `[Joca Studio] A pessoa desligou o serviço de tarefas e este pedido caducou: ${pedido.description} Segue sem isso e não tentes por outra via.`,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not tell the chat its request ended", { cause }),
        ),
      );
    }
  });
  yield* Effect.acquireRelease(
    Effect.sync(() => registarAnulador(anular)),
    (tirar) => Effect.sync(tirar),
  );

  /** Stops what an assistant is running now, or every assistant, without starting what waits. */
  const interromper = Effect.fn("JocaPermissoes.interromper")(
    function* (assistantId: AssistantId | null, porque: string) {
      const { threads: shells } = yield* threads.getShellSnapshot();
      yield* Effect.forEach(
        shells.filter((shell) => shell.activeRunId !== null),
        (shell) =>
          Effect.gen(function* () {
            const autoridade = yield* assistentes.autoridadeDoFio(shell.id);
            if (
              autoridade.tipo === "nenhuma" ||
              (assistantId !== null && autoridade.assistantId !== assistantId) ||
              shell.activeRunId === null
            ) {
              return;
            }
            if (assistantId === null) {
              // A queue the person had already held stays held after they turn the rest on.
              const { runs } = yield* threads.getThreadRecords(shell.id, ["runs"], {
                runStatuses: ["queued"],
              });
              if (!runs.some((run) => run.queueHeld === true)) {
                yield* guardarParaORetomar({ tipo: "fila", threadId: shell.id }, Effect.void);
              }
            }
            yield* threads.dispatch({
              type: "run.interrupt",
              commandId: CommandId.make(`joca-permissoes:parar:${yield* novoId}`),
              threadId: shell.id,
              runId: shell.activeRunId,
              holdQueue: true,
            });
            yield* registo.registar({
              origin: { type: "owner" },
              kind: "stop",
              action: `${porque}: parou «${shell.title}»`.slice(0, 200),
              actionKind: null,
              result: "ok",
              threadId: shell.id,
              ...(autoridade.assistantId === null ? {} : { assistantId: autoridade.assistantId }),
            });
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not stop an assistant's chat", {
                threadId: shell.id,
                cause,
              }),
            ),
          ),
        { discard: true, concurrency: 4 },
      );
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not list the assistants' running chats", { cause }),
        ),
      ),
  );

  const definir: JocaPermissoes["Service"]["definir"] = Effect.fn("JocaPermissoes.definir")(
    function* (input) {
      const { assistantId, capability, target, effect, by } = input;
      yield* assistentes.obter(assistantId).pipe(
        Effect.mapError(
          (error) =>
            new JocaPermissionError({
              reason: error.reason === "not-found" ? "not-found" : "io",
              detail: error.detail,
            }),
        ),
      );
      if (effect === "allow" && soUmaVez({ capability, target })) {
        return yield* new JocaPermissionError({
          reason: "invalid",
          detail: "This is asked for every time.",
        });
      }
      const momento = iso(yield* agora);
      yield* cadeado.withPermits(1)(
        sql.withTransaction(
          Effect.gen(function* () {
            if (effect === "ask") {
              yield* retirarPermissao({ assistantId, capability, target, by, momento });
            } else {
              yield* guardarPermissao({
                assistantId,
                capability,
                target,
                effect,
                source: "settings",
                requestId: null,
                by,
                momento,
              });
            }
            // Taking it off also takes back a «once» still waiting for its call.
            if (effect !== "allow") {
              yield* sql`
                UPDATE assistant_permission_requests SET state = 'expired'
                WHERE assistant_id = ${assistantId} AND capability = ${capability}
                  AND (target = ${target} OR ${target} = '*') AND state = 'approved'
              `;
            }
          }),
        ),
      );
      yield* anotar({
        origem: { type: "owner" },
        assistantId,
        capability,
        acao: `${
          effect === "allow"
            ? "Passou a poder"
            : effect === "deny"
              ? "Nunca pode"
              : "Volta a pedir para"
        } ${fraseDaAcao(capability, target)}`,
        result: "ok",
      });
      yield* publicar;
      // Every tool call reads the table again, but a running agent already holds the account's key.
      if (
        effect !== "allow" &&
        capability === "access" &&
        (target === "*" || target.startsWith("connection:"))
      ) {
        yield* interromper(assistantId, "Conta retirada");
      }
      return yield* permissoesDe(assistantId);
    },
    (effect) =>
      effect.pipe(
        Effect.catchTags({
          SqlError: (error) => semResposta(Effect.fail(error)),
          SchemaError: (error) => semResposta(Effect.fail(error)),
        }),
      ),
  );

  const suspender: JocaPermissoes["Service"]["suspender"] = Effect.fn("JocaPermissoes.suspender")(
    function* (suspended, by) {
      const momento = iso(yield* agora);
      const antes = yield* suspensoEm;
      if (suspended !== (antes !== null)) {
        yield* sql`
          INSERT INTO assistants_control (singleton, suspended_at, suspended_by, updated_at)
          VALUES (1, ${suspended ? momento : null}, ${suspended ? by : null}, ${momento})
          ON CONFLICT (singleton) DO UPDATE SET suspended_at = excluded.suspended_at,
            suspended_by = excluded.suspended_by, updated_at = excluded.updated_at
        `.pipe(semResposta);
        yield* registo.registar({
          origin: { type: "owner" },
          kind: "stop",
          action:
            (yield* lingua) === "pt"
              ? suspended
                ? "travou todos os assistentes"
                : "retomou os assistentes"
              : suspended
                ? "stopped every assistant"
                : "resumed the assistants",
          actionKind: null,
          result: suspended ? "ok" : "resumed",
        });
        yield* assistentes.publicarMudanca;
      }
      if (suspended) {
        // A «sim» not spent yet was for then, not for whenever the assistants go on.
        yield* cadeado.withPermits(1)(
          sql`
            UPDATE assistant_permission_requests SET state = 'expired' WHERE state = 'approved'
          `.pipe(semResposta),
        );
      }
      if (suspended) yield* regraDoGithub()?.esquecerPassesParados ?? Effect.void;
      // Again even when already stopped: the first press may have missed a chat that was starting.
      if (suspended) yield* interromper(null, "Travar tudo");
      return { suspendedAt: suspended ? (antes ?? momento) : null };
    },
  );

  const ambienteDasContas: JocaPermissoes["Service"]["ambienteDasContas"] = Effect.fn(
    "JocaPermissoes.ambienteDasContas",
  )(function* (assistantId) {
    const { jocaApiKeys } = yield* settings.getSettings.pipe(semResposta);
    if (jocaApiKeys.length === 0) return {};
    const permissoes =
      assistantId === null ? [] : yield* permissoesDe(assistantId).pipe(semResposta);
    const doAcesso = permissoes.filter(({ capability }) => capability === "access");
    const pode = (id: string) => {
      const dadas = doAcesso.filter(
        ({ target }) => target === "*" || target === `connection:${id}`,
      );
      return dadas.length > 0 && dadas.every(({ effect }) => effect === "allow");
    };
    return Object.fromEntries(
      jocaApiKeys
        .filter((chave) => !pode(chave.id))
        .map((chave) => [chave.variable, Redacted.make("")]),
    );
  });

  const avisarDeOrdem: JocaPermissoes["Service"]["avisarDeOrdem"] = Effect.fn(
    "JocaPermissoes.avisarDeOrdem",
  )(function* ({ assistantId, threadId, source, summary }) {
    const acao = limparSegredos(`Texto de fora com ordens (${source}): ${summary}`);
    yield* anotar({
      origem: { type: "chat", threadId, title: "" },
      assistantId,
      threadId,
      capability: null,
      acao,
      result: "blocked",
    });
    yield* avisos
      .criar({
        kind: "done",
        title:
          (yield* lingua) === "pt"
            ? "Um texto de fora tentou dar ordens ao assistente"
            : "Text from outside tried to give the assistant orders",
        body: acao,
        urgent: false,
        source: { type: "rule" },
        target: { environmentId: null, threadId },
        chave: `report:${threadId}`,
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not tell the person about outside orders", { cause }),
        ),
      );
  });

  const varrer: JocaPermissoes["Service"]["varrer"] = Effect.gen(function* () {
    const momento = iso(yield* agora);
    const linhas = yield* cadeado.withPermits(1)(
      sql`
        UPDATE assistant_permission_requests SET state = 'expired'
        WHERE state IN ('open', 'approved') AND expires_at <= ${momento}
        RETURNING ${colunasDoPedido}, decided_at AS "decidedAt"
      `.pipe(Effect.flatMap(decodeRequestsDecididos)),
    );
    yield* inteiros.esquecer([]);
    yield* noChats.limpar;
    if (linhas.length === 0) return;
    const semDecisao = linhas.filter(({ decidedAt }) => decidedAt === null);
    for (const pedido of linhas) {
      yield* anotar({
        origem: { type: "system" },
        assistantId: pedido.assistantId,
        threadId: pedido.threadId,
        capability: pedido.capability,
        acao: pedido.description,
        result: "expired",
      });
    }
    for (const noticeId of new Set(semDecisao.map((pedido) => pedido.noticeId))) {
      if (noticeId === null) continue;
      // The routines' sweep also expires old notices, and says so itself.
      const aberto = yield* avisos.obter(noticeId).pipe(
        Effect.map((aviso) => aviso.status === "open"),
        Effect.orElseSucceed(() => false),
      );
      yield* atualizarAviso(noticeId, "expired");
      if (!aberto) continue;
      const pedido = semDecisao.find((candidato) => candidato.noticeId === noticeId)!;
      yield* avisos
        .criar({
          kind: "done",
          title:
            (yield* lingua) === "pt"
              ? "Um pedido expirou sem resposta em 24 h"
              : "A request expired with no answer in 24 h",
          body: pedido.description,
          urgent: false,
          source: { type: "rule" },
          target: { environmentId: pedido.threadEnvironmentId, threadId: pedido.threadId },
          chave: `${noticeId}:expired`,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not say that a request expired", { cause }),
          ),
        );
    }
    yield* publicar;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not sweep permission requests", { cause }),
    ),
    Effect.withSpan("JocaPermissoes.varrer"),
  );

  const deLonge: JocaPermissoes["Service"]["deLonge"] = Effect.fn("JocaPermissoes.deLonge")(
    function* ({ pergunta, maquina }) {
      const { environmentId } = pergunta;
      const momento = iso(yield* agora);
      if (pergunta.op === "answers") {
        if (pergunta.requestIds.length === 0) return { op: "answers", answers: [] } as const;
        const linhas = yield* sql<{ id: string; state: string; expiresAt: string }>`
          SELECT request_id AS id, state, expires_at AS "expiresAt"
          FROM assistant_permission_requests
          WHERE thread_environment_id = ${environmentId}
            AND request_id IN ${sql.in(pergunta.requestIds)}
        `;
        return {
          op: "answers",
          answers: pergunta.requestIds.map((id) => {
            const linha = linhas.find((uma) => uma.id === id);
            const { state = "expired", expiresAt = "" } = linha ?? {};
            return {
              id,
              answer:
                state === "used" || (state === "approved" && expiresAt > momento)
                  ? ("approved" as const)
                  : state === "declined"
                    ? ("declined" as const)
                    : state === "open" && expiresAt > momento
                      ? ("open" as const)
                      : ("expired" as const),
            };
          }),
        } as const;
      }
      const { assistantId } = pergunta;
      const assistente = yield* assistentes.obter(assistantId).pipe(
        Effect.mapError(
          (error) =>
            new JocaPermissionError({
              reason: error.reason === "not-found" ? "not-found" : "io",
              detail: error.detail,
            }),
        ),
      );
      const parado = (yield* suspensoEm) !== null;
      if (pergunta.op === "read") {
        return {
          op: "read",
          suspended: parado,
          minimalApprovals: yield* poucasAprovacoes,
          permissions: (yield* permissoesDe(assistantId)).filter(valeLonge),
          ...(pergunta.threadId === undefined
            ? {}
            : { chat: yield* noChats.de(pergunta.threadId, environmentId) }),
          ...(pergunta.launcherThreadId === undefined
            ? {}
            : { yolo: yield* yolos.em(pergunta.launcherThreadId) }),
          known: yield* Effect.forEach(pergunta.contacts, ({ channel, hashes }) =>
            conhecidos(assistantId, channel, hashes),
          ),
        } as const;
      }
      if (pergunta.op === "spend") {
        // Under the lock: «Travar tudo» takes back every «sim» still to spend.
        const spent =
          !parado &&
          (yield* cadeado.withPermits(1)(
            gastarLicenca(pergunta.threadId, pergunta.callKey, momento, environmentId),
          ));
        if (spent) yield* publicar;
        return { op: "spend", spent } as const;
      }
      if (pergunta.op === "release") {
        if (parado) return { op: "release" } as const;
        const abertos = yield* sql`
          SELECT ${colunasDoPedido} FROM assistant_permission_requests
          WHERE thread_id = ${pergunta.threadId} AND thread_environment_id = ${environmentId}
            AND assistant_id = ${assistantId} AND state = 'open' AND expires_at > ${momento}
        `.pipe(Effect.flatMap(decodeRequests));
        // That machine answers for what runs on it, and asks «answers» for these next.
        const libertos = yield* cadeado.withPermits(1)(
          responderEmYolo(abertos, environmentId, momento),
        );
        const naSua = yield* lingua;
        for (const { capability, description } of libertos) {
          yield* anotar({
            origem: {
              type: "chat",
              threadId: pergunta.threadId,
              title: limparSegredos(maquina).slice(0, MAX_MAQUINA),
            },
            assistantId,
            threadId: pergunta.threadId,
            capability,
            acao: description,
            result: "ok",
            detail: correuEmYolo(naSua),
          });
        }
        if (libertos.length > 0) yield* publicar;
        return { op: "release" } as const;
      }
      if (parado) return { op: "ask", request: null } as const;
      const naSua = yield* lingua;
      // With no «…», which would say that part of the request is not shown.
      const nome = limparSegredos(maquina).slice(0, MAX_MAQUINA).trim();
      const comMaquina = (texto: string) =>
        `${naSua === "pt" ? "Em" : "On"} «${nome}»: ${texto}`.replace(INVISIVEIS, "\u{FFFD}");
      const descricao = comMaquina(pergunta.description);
      const noticeId = yield* pedir({
        threadId: pergunta.threadId,
        ambiente: environmentId,
        ferramenta: pergunta.tool,
        chave: pergunta.callKey,
        chaveNasRegras: null,
        assistantId,
        nome: assistente.name,
        rotina: pergunta.routine,
        lingua: naSua,
        falta: pergunta,
        hashes: pergunta.recipientHashes,
        reason: pergunta.reason,
        // Marked as cut when it does not fit, so that it can only be declined.
        descricao: descricao.length > 300 ? `${descricao.slice(0, MAX_CURTO)} …` : descricao,
        inteiro:
          pergunta.whole === null
            ? null
            : { ...pergunta.whole, text: comMaquina(pergunta.whole.text) },
        simChega: !pergunta.onlyDecline,
        escritaPorVer: pergunta.unseen,
        noChat:
          pergunta.chatAlways === undefined
            ? undefined
            : (noChatDoPedido({ ...pergunta, noChat: pergunta.chatAlways }) ?? undefined),
        pedeEmYolo: pergunta.yoloAsks,
        // Never less than what is asked for: the other machine only adds to it.
        confirmar: pergunta.confirm || comConfirmacao(pergunta.capability).confirm === true,
        porVoz: false,
      });
      if (noticeId === null) return { op: "ask", request: null } as const;
      const [linha] = yield* sql<{ id: string }>`
        SELECT request_id AS id FROM assistant_permission_requests
        WHERE thread_id = ${pergunta.threadId} AND thread_environment_id = ${environmentId}
          AND call_key = ${pergunta.callKey} AND state IN ('open', 'approved')
      `;
      yield* anotar({
        origem: { type: "chat", threadId: pergunta.threadId, title: nome },
        assistantId,
        threadId: pergunta.threadId,
        capability: pergunta.capability,
        acao: descricao,
        result: "asked",
      });
      return {
        op: "ask",
        request: linha === undefined ? null : { id: linha.id, noticeId },
      } as const;
    },
    (effect) =>
      effect.pipe(
        Effect.catchTags({
          SqlError: (error) => semResposta(Effect.fail(error)),
          SchemaError: (error) => semResposta(Effect.fail(error)),
        }),
      ),
  );

  let voltaDasRespostas = 0;
  const verRespostas: JocaPermissoes["Service"]["verRespostas"] = Effect.gen(function* () {
    voltaDasRespostas += 1;
    const milis = yield* agora;
    const todos = (yield* esperas.todas).filter(
      ({ pedidoEm }) =>
        milis - pedidoEm < RECENTE_MS || voltaDasRespostas % VOLTAS_DOS_ANTIGOS === 0,
    );
    const porCasa = Map.groupBy(todos, ({ casa }) => casa);
    yield* Effect.forEach(
      porCasa,
      Effect.fnUntraced(function* ([casa, daCasa]) {
        const respostas = yield* perguntarACasa(casa, {
          op: "answers",
          requestIds: daCasa.slice(0, 200).map(({ requestId }) => requestId),
        }).pipe(
          Effect.map(({ answers }) => new Map(answers.map(({ id, answer }) => [id, answer]))),
          // It may be asleep: asked again next time, until the request's own end.
          Effect.catchTags({ SemCasa: () => Effect.succeed(new Map<string, "open">()) }),
        );
        for (const { requestId, threadId, descricao, ate } of daCasa) {
          const resposta = respostas.get(requestId) ?? "open";
          if (resposta === "open" && milis < ate) continue;
          yield* avisarFio(
            threadId,
            resposta === "approved"
              ? dizerQueAprovou(descricao)
              : resposta === "declined"
                ? dizerQueRecusou(descricao)
                : `[Joca Studio] Este pedido caducou sem resposta da pessoa: ${descricao} Segue sem isso e não tentes por outra via.`,
          );
          yield* esperas.tirar(requestId);
        }
      }),
      { discard: true, concurrency: 4 },
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not hear what was answered on another machine", { cause }),
    ),
    Effect.withSpan("JocaPermissoes.verRespostas"),
  );

  return JocaPermissoes.of({
    deLonge,
    verRespostas,
    avaliar,
    gastarSim,
    ler,
    mudancas,
    decidir,
    decidirPorVoz,
    permitirNoChat,
    cobreNoChat,
    definirYolo,
    emYolo: yolos.em,
    modoYolo: yolos.modo,
    descreverOrdem,
    responderOrdem,
    passaEmYolo,
    yoloLigado: Stream.fromPubSub(yoloLigado),
    retirarNoChat,
    noChatDaChamada,
    definir,
    suspender,
    suspensoEm,
    ambienteDasContas,
    comandoAcabou,
    comandoParou,
    voltaAcabou,
    outroFornecedorComecou,
    tetoDoModo,
    avisarDeOrdem,
    varrer,
  });
});

export const layer = Layer.effect(JocaPermissoes, make);
