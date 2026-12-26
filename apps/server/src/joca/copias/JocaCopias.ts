// oxlint-disable effecttsgo/node-builtin-import -- The backup is files and streams; Effect has no gzip nor statfs.
// Joca Studio — cópias de segurança: uma por dia e à mão, sempre cifradas (`formato.ts`), para uma pasta ou
// outra máquina. Levam o cofre, as conversas e os assistentes; o que fica de fora diz-se (`FORA_DA_COPIA`).
// Cada uma relê-se inteira antes de contar, guardam-se as últimas e uma falha dá um aviso.
// Repor é abrir (verifica tudo, não muda nada), confirmar e preparar; entra tudo no arranque seguinte
// (`arranque.ts`).
// O estado vive num ficheiro e não na base de dados, porque repor as conversas troca a base.
import {
  EnvironmentId,
  type JocaBackupConfigureInput,
  type JocaBackupCopies,
  JocaBackupError,
  type JocaBackupErrorCode,
  type JocaBackupOpened,
  type JocaBackupOpenInput,
  JocaBackupPlace,
  type JocaBackupPreview,
  type JocaBackupRef,
  type JocaBackupRestored,
  type JocaBackupRestoreInput,
  JocaBackupRun,
  type JocaBackupRunInput,
  type JocaBackupStatus,
  type JocaVaultError,
} from "@t3tools/contracts";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import packageJson from "../../../package.json" with { type: "json" };
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { chaveDaMaquina, desembrulhar, KDF_DA_FRASE } from "../cofre/recuperacao/frase.ts";
import { type CofreDaqui, JocaCofre, mesmoCofre } from "../cofre/tipos.ts";
import { type Lingua, linguaDaPessoa } from "../gasto/frases.ts";
import { seccaoDosAssistentes } from "./assistentes.ts";
import {
  desistirDaReposicao,
  type Falha,
  falhaAvisada,
  lerFalha,
  type PastasDaReposicao,
  prepararReposicao,
} from "./arranque.ts";
import { seccaoDasConversas } from "./conversas.ts";
import { type Destino, destinoMaquina, destinoPasta } from "./destinos.ts";
import {
  type CabecalhoDaCopia,
  escreverCopia,
  EXTENSAO,
  lerCabecalho,
  lerCopia,
} from "./formato.ts";
import {
  A_LARGAR,
  A_PREPARAR,
  ANTES_DA_REPOSICAO,
  faltaReiniciar,
  pastaDasCopias,
} from "./pendente.ts";
import {
  ErroDeCopia,
  type MotivoDaCopia,
  type ReposicaoPreparada,
  type SeccaoDeCopia,
  type SeccaoExportada,
  seccoesRegistadas,
} from "./seccoes.ts";

const DIA_MS = 24 * 60 * 60 * 1000;
const REPETIR_MS = 60 * 60 * 1000;
const ABERTA_EXPIRA_MS = 30 * 60 * 1000;
const MAX_ESPERA_COFRE_MS = 36 * 60 * 60 * 1000;
/** How many names of copies made here are remembered, newest first. */
const MAX_FEITAS = 200;

/** What no copy takes, so the screen can say it. */
const FORA_DA_COPIA: JocaBackupPreview["leftOut"] = [
  "projectFiles",
  "screenRecordings",
  "linkedAccounts",
  "appSettings",
  "deletedAssistants",
  "activityHistory",
  "agentSessions",
];

const CODIGOS: Record<MotivoDaCopia, JocaBackupErrorCode> = {
  "sem-frase": "noPhrase",
  "sem-chave": "vaultUnavailable",
  "sem-destino": "noDestination",
  destino: "destination",
  espaco: "space",
  frase: "phrase",
  estragada: "damaged",
  versao: "newerVersion",
  conflito: "conflict",
  interrompida: "interrupted",
  falhou: "failed",
};

const PORQUE: Record<
  Lingua,
  Partial<Record<JocaBackupErrorCode, string>> & { readonly failed: string }
> = {
  pt: {
    noPhrase: "Falta criar a frase de recuperação do cofre.",
    vaultUnavailable: "A máquina do cofre não respondeu.",
    destination:
      "Não foi possível usar o sítio escolhido. Confirma que o disco ou a máquina está ligada.",
    space: "Não há espaço livre suficiente.",
    failed: "Algo correu mal a meio.",
  },
  en: {
    noPhrase: "The vault’s recovery phrase hasn’t been created yet.",
    vaultUnavailable: "The vault’s computer didn’t answer.",
    destination:
      "The chosen place couldn’t be used. Check that the disk or the computer is connected.",
    space: "There isn’t enough free space.",
    failed: "Something went wrong half way.",
  },
};

const avisoDaFalha = (lingua: Lingua, code: JocaBackupErrorCode) => {
  const porque = PORQUE[lingua][code] ?? PORQUE[lingua].failed;
  return lingua === "pt"
    ? {
        title: "A cópia de segurança não foi feita",
        body: `${porque} A última cópia boa continua guardada. Vê em Definições, Cofre.`,
      }
    : {
        title: "The backup wasn’t made",
        body: `${porque} The last good backup is still kept. See Settings, Vault.`,
      };
};

const avisoDaMudanca = (lingua: Lingua) =>
  lingua === "pt"
    ? {
        title: "O cofre mudou para esta máquina e ainda não tem cópia de segurança",
        body: "Escolhe onde a guardar e liga a cópia diária em Definições, Cofre. Até haver uma, as cópias antigas com o cofre não se apagam.",
      }
    : {
        title: "The vault moved to this computer and has no backup yet",
        body: "Choose where to keep it and turn on the daily backup in Settings, Vault. Until there is one, the old backups with the vault aren’t deleted.",
      };

const avisoDaReposicao = (lingua: Lingua, { cofreEm, guardadoEm }: Falha) =>
  lingua === "pt"
    ? {
        title: "A cópia de segurança não foi reposta",
        body: `Não foi possível pô-la no lugar ao reiniciar. ${
          cofreEm !== undefined
            ? `As conversas e os assistentes ficaram como estavam, mas o cofre já é o da cópia. O que cá estava continua guardado em: ${cofreEm}`
            : guardadoEm === null
              ? "Ficou tudo como estava antes."
              : `Alguns ficheiros dos assistentes ou do cofre não voltaram ao sítio e estão guardados em: ${guardadoEm}`
        } Podes tentar outra vez em Definições, Cofre.`,
      }
    : {
        title: "The backup wasn’t restored",
        body: `It couldn’t be put in place at the restart. ${
          cofreEm !== undefined
            ? `The conversations and the assistants stayed as they were, but the vault is already the backup’s. The one from before is still kept in: ${cofreEm}`
            : guardadoEm === null
              ? "Everything stayed as it was before."
              : `Some files of the assistants or the vault did not go back and are kept in: ${guardadoEm}`
        } You can try again in Settings, Vault.`,
      };

const CofreCopiado = Schema.Struct({
  cofreId: Schema.String,
  chegada: Schema.NullOr(Schema.String),
});
const Estado = Schema.Struct({
  versao: Schema.Literal(1),
  diaria: Schema.Boolean,
  destino: Schema.NullOr(JocaBackupPlace),
  guardar: Schema.Int,
  corrida: Schema.NullOr(JocaBackupRun),
  ultimaBoa: Schema.NullOr(Schema.String),
  /** The order they were made in, which a wrong clock does not change. */
  feitas: Schema.optionalKey(Schema.Array(Schema.String)),
  avisoId: Schema.NullOr(Schema.String),
  /** The vault inside the last good backup made here. */
  cofre: Schema.optionalKey(Schema.NullOr(CofreCopiado)),
  /** The notice about a vault that moved here and has no backup yet. One for each move. */
  avisoDaChegada: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ chegada: Schema.String, id: Schema.String })),
  ),
});
type Estado = typeof Estado.Type;
const INICIAL: Estado = {
  versao: 1,
  diaria: true,
  destino: null,
  guardar: 7,
  corrida: null,
  ultimaBoa: null,
  avisoId: null,
};
const EstadoJson = Schema.fromJsonString(Estado);
const decodeEstado = Schema.decodeSync(EstadoJson);
const encodeEstado = Schema.encodeSync(EstadoJson);

const ChaveDeCopia = Schema.Union([
  Schema.Struct({
    frase: Schema.Struct({
      kdf: Schema.Literal(KDF_DA_FRASE),
      sal: Schema.String,
      chave: Schema.String,
    }),
    chave: Schema.String,
    /** The machine that keeps the vault already has a backup of it. */
    cofreComCopia: Schema.Boolean,
  }),
  Schema.Struct({ frase: Schema.Null }),
]);
const decodeChave = Schema.decodeUnknownOption(ChaveDeCopia);

export class JocaCopias extends Context.Service<
  JocaCopias,
  {
    readonly estado: Effect.Effect<JocaBackupStatus>;
    /**
     * While a restore waits for a restart, the folder where what was here will be kept; null otherwise.
     * What is written meanwhile would be lost, so it is refused (`pendente.ts`).
     */
    readonly porReiniciar: Effect.Effect<string | null>;
    /** Starts with the current one. */
    readonly mudancasDoReinicio: Stream.Stream<string | null>;
    readonly configurar: (
      input: JocaBackupConfigureInput,
    ) => Effect.Effect<JocaBackupStatus, JocaBackupError>;
    /** Answers when it ends. A `requestId` that already ran is not run again. */
    readonly fazer: (input: JocaBackupRunInput) => Effect.Effect<JocaBackupStatus, JocaBackupError>;
    readonly listar: (lugar: JocaBackupPlace) => Effect.Effect<JocaBackupCopies, JocaBackupError>;
    /** How big the next copy would be, before making it, and what it leaves out. */
    readonly medir: Effect.Effect<JocaBackupPreview, JocaBackupError>;
    readonly abrir: (
      input: JocaBackupOpenInput,
    ) => Effect.Effect<JocaBackupOpened, JocaBackupError>;
    readonly repor: (
      input: JocaBackupRestoreInput,
    ) => Effect.Effect<JocaBackupRestored, JocaBackupError | JocaVaultError>;
    /** Gives up a restore still waiting for a restart: everything here stays as it was. */
    readonly desistir: Effect.Effect<JocaBackupStatus, JocaBackupError>;
    readonly largar: (requestId: string) => Effect.Effect<JocaBackupStatus>;
    /** An opened copy, to take one assistant out of it without restoring the rest. */
    readonly aberta: (requestId: string) => Effect.Effect<CopiaAberta, JocaBackupError>;
    /** At start: what a restart cut is no longer running. */
    readonly arrancar: Effect.Effect<void>;
    /** Every few minutes: today's copy if it is missing, and old openings forgotten. */
    readonly varrer: Effect.Effect<void>;
  }
>()("t3/joca/copias/JocaCopias") {}

export interface CopiaAberta {
  /** Where it was taken out to, one folder per section. */
  readonly conteudo: string;
  readonly app: string;
  readonly ambiente: EnvironmentId;
  readonly maquina: string;
}

interface Aberta extends CopiaAberta {
  readonly ref: JocaBackupRef;
  readonly pasta: string;
  readonly preparadas: ReadonlyArray<{
    readonly id: string;
    readonly preparada: ReposicaoPreparada;
  }>;
  readonly expiraEm: number;
}

const mesmaRef = (a: JocaBackupRef, b: JocaBackupRef) =>
  a.environmentId === b.environmentId && a.folderRef === b.folderRef && a.name === b.name;

const traduzir = (cause: unknown): ErroDeCopia =>
  cause instanceof ErroDeCopia
    ? cause
    : typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOSPC"
      ? new ErroDeCopia("espaco", "The disk is full.")
      : new ErroDeCopia("falhou", "The backup could not be finished.");

const make = Effect.fn("JocaCopias.make")(function* (opcoes?: {
  /** Tests: the registered sections otherwise. */
  readonly seccoes?: () => ReadonlyArray<SeccaoDeCopia>;
}) {
  const config = yield* ServerConfig.ServerConfig;
  const cofre = yield* JocaCofre;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const ambiente = yield* ServerEnvironment.ServerEnvironment;
  const correr = Effect.runPromiseWith(yield* Effect.context<never>());
  const este = yield* ambiente.getEnvironmentId;
  const settings = yield* ServerSettings.ServerSettingsService;
  const lingua = settings.getSettings.pipe(
    Effect.map(linguaDaPessoa),
    Effect.orElseSucceed(() => "en" as const),
  );
  const pasta = pastaDasCopias(config.stateDir);
  const lerPorReiniciar = () =>
    faltaReiniciar(config.stateDir) ? NodePath.join(pasta, ANTES_DA_REPOSICAO) : null;
  const reinicio = yield* SubscriptionRef.make(lerPorReiniciar());
  const ficheiroDoEstado = NodePath.join(pasta, "estado.json");
  const pastas: PastasDaReposicao = {
    baseDir: config.baseDir,
    stateDir: config.stateDir,
    dbPath: config.dbPath,
    attachmentsDir: config.attachmentsDir,
    pasta,
    plataforma: yield* HostProcess.Platform,
  };
  const daCasa = [cofre.seccaoDeCopia, seccaoDasConversas(pastas), seccaoDosAssistentes(pastas)];
  const seccoes =
    opcoes?.seccoes ??
    (() => [
      ...daCasa,
      ...seccoesRegistadas().filter(({ id }) => !daCasa.some((s) => s.id === id)),
    ]);
  // One copy, opening or restore at a time: each may use a lot of disk, and scrypt 130 MB.
  const cadeado = yield* Semaphore.make(1);
  const abertas = new Map<string, Aberta>();
  const repostas = new Map<string, JocaBackupRestored>();

  const tentar = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: traduzir }).pipe(
      Effect.tapError((error) =>
        // The reason only: a cause may quote a path or the content.
        Effect.logWarning("JOCA backup step failed", { reason: error.motivo }),
      ),
      Effect.mapError(
        (error) => new JocaBackupError({ code: CODIGOS[error.motivo], detail: error.message }),
      ),
    );

  let atual: Estado = yield* Effect.promise(() =>
    NodeFSP.readFile(ficheiroDoEstado, "utf8").then(decodeEstado, () => INICIAL),
  );
  const guardarEstado = (mudar: (estado: Estado) => Estado) =>
    tentar(async () => {
      const novo = mudar(atual);
      await NodeFSP.mkdir(pasta, { recursive: true, mode: 0o700 });
      const temporario = `${ficheiroDoEstado}.${NodeCrypto.randomUUID()}.tmp`;
      await NodeFSP.writeFile(temporario, encodeEstado(novo), { mode: 0o600 });
      await NodeFSP.rename(temporario, ficheiroDoEstado);
      atual = novo;
    });

  const estado: JocaCopias["Service"]["estado"] = Effect.promise(async () => ({
    daily: atual.diaria,
    destination: atual.destino,
    keep: atual.guardar,
    run: atual.corrida,
    lastSuccessAt: atual.ultimaBoa,
    restartPending: faltaReiniciar(config.stateDir),
    restoreFailed: (await lerFalha(pasta)) !== null,
  }));

  const destinoDe = (lugar: JocaBackupPlace): Destino => {
    if (lugar.environmentId === este) {
      if (lugar.folderRef === null) throw new ErroDeCopia("sem-destino", "Choose a folder.");
      return destinoPasta(lugar.folderRef);
    }
    const alvo: EnvironmentId = lugar.environmentId;
    return destinoMaquina((pedido) => correr(cofre.pedirCopia(alvo, pedido)));
  };

  const configurar: JocaCopias["Service"]["configurar"] = Effect.fn("JocaCopias.configurar")(
    function* (input) {
      const { destination } = input;
      if (destination !== undefined && destination !== null) {
        // Fails here, with the person looking, and not at night.
        yield* tentar(() => destinoDe(destination).listar());
        if (destination.folderRef?.endsWith(EXTENSAO) === true) {
          return yield* new JocaBackupError({ code: "destination", detail: "Choose a folder." });
        }
      }
      yield* guardarEstado((antes) => ({
        ...antes,
        ...(input.daily === undefined ? {} : { diaria: input.daily }),
        ...(destination === undefined ? {} : { destino: destination }),
        ...(input.keep === undefined ? {} : { guardar: input.keep }),
      }));
      return yield* estado;
    },
  );

  const chaveDesta = async () => {
    const resposta = await correr(cofre.executar({ op: "chaveDeCopia" }));
    const lida = resposta.ok ? decodeChave(resposta.valor) : Option.none();
    if (Option.isNone(lida)) {
      throw new ErroDeCopia("sem-chave", "The vault did not answer, so nothing can be sealed.");
    }
    if (lida.value.frase === null) {
      throw new ErroDeCopia("sem-frase", "Create the recovery phrase first.");
    }
    return {
      frase: lida.value.frase,
      chave: new Uint8Array(Buffer.from(lida.value.chave, "base64url")),
      cofreComCopia: lida.value.cofreComCopia,
    };
  };

  const criarCopia = async (
    id: string,
    criadaEm: string,
    maquina: string,
    lugar: JocaBackupPlace,
  ): Promise<CofreDaqui | null> => {
    const destino = destinoDe(lugar);
    // First of all: without the disk or the machine there is no point in the rest.
    await destino.listar();
    const { chave, cofreComCopia, frase } = await chaveDesta();
    const impressao = await correr(cofre.impressao).catch(() => {
      throw new ErroDeCopia("sem-chave", "This machine's own key could not be read.");
    });
    const cofreDaqui = await correr(cofre.cofreDaqui);
    const trabalho = NodePath.join(pasta, "a-fazer");
    await NodeFSP.rm(trabalho, { recursive: true, force: true });
    await NodeFSP.mkdir(trabalho, { recursive: true, mode: 0o700 });
    const exportadas: Array<{ id: string; versao: number; exportada: SeccaoExportada }> = [];
    try {
      for (const seccao of seccoes()) {
        const temporaria = NodePath.join(trabalho, seccao.id);
        await NodeFSP.mkdir(temporaria, { mode: 0o700 });
        const exportada = await seccao.exportar(temporaria);
        if (exportada !== null)
          exportadas.push({ id: seccao.id, versao: seccao.versao, exportada });
      }
      const comCofre = exportadas.some(({ id }) => id === cofre.seccaoDeCopia.id);
      const ficheiro = NodePath.join(trabalho, `copia${EXTENSAO}`);
      const cabecalho: CabecalhoDaCopia = {
        formato: "joca-copia",
        versao: 1,
        id,
        criadaEm,
        ambiente: este,
        maquina: impressao,
        comCofre,
        frase,
      };
      await escreverCopia({
        destino: ficheiro,
        cabecalho,
        chave,
        manifesto: {
          app: packageJson.version,
          maquina,
          seccoes: exportadas.map(({ id, versao, exportada }) => ({
            id,
            versao,
            itens: exportada.itens,
          })),
        },
        seccoes: exportadas,
      });
      await lerCopia({
        ficheiro,
        aberta: await lerCabecalho(ficheiro),
        chave,
        extrairPara: null,
        emMemoria: new Set(),
      });
      const nome = `joca-${criadaEm.slice(0, 19).replace(/[:T]/g, "-")}-${id.slice(0, 8)}${EXTENSAO}`;
      await destino.guardar(ficheiro, nome);
      const feitas = [nome, ...(atual.feitas ?? [])].slice(0, MAX_FEITAS);
      await correr(guardarEstado((antes) => ({ ...antes, feitas })));
      // Only this machine's, only after the new one is in place. The ones with the vault stay while no
      // other backup has it: it moved, and its new home made none yet. The order they were made in
      // comes first: by date alone, a clock set wrong would delete the good ones.
      const posicao = (caminho: string) => {
        const i = feitas.indexOf(caminho.slice(caminho.lastIndexOf("/") + 1));
        return i === -1 ? feitas.length : i;
      };
      const minhas = (await destino.listar())
        .filter((copia) => copia.maquina === impressao)
        .toSorted((a, b) => posicao(a.nome) - posicao(b.nome));
      for (const velha of minhas.slice(atual.guardar)) {
        if (comCofre || cofreComCopia || !velha.comCofre) await destino.apagar(velha.nome);
      }
      return comCofre ? cofreDaqui : null;
    } finally {
      for (const { exportada } of exportadas) await exportada.limpar?.().catch(() => {});
      await NodeFSP.rm(trabalho, { recursive: true, force: true });
    }
  };

  const avisarFalha = Effect.fn("JocaCopias.avisarFalha")(
    function* (code: JocaBackupErrorCode) {
      if (atual.avisoId !== null) return;
      const agora = yield* Clock.currentTimeMillis;
      // The vault machine may only be asleep: it counts after a day and a half without a copy.
      const ultima = atual.ultimaBoa === null ? 0 : Date.parse(atual.ultimaBoa);
      // A last copy dated in the future says nothing about how long ago it was.
      if (code === "vaultUnavailable" && agora >= ultima && agora - ultima < MAX_ESPERA_COFRE_MS) {
        return;
      }
      const aviso = yield* avisos.criar({
        kind: "needsYou",
        ...avisoDaFalha(yield* lingua, code),
        urgent: false,
        source: { type: "system" },
      });
      yield* guardarEstado((antes) => ({ ...antes, avisoId: aviso.id }));
    },
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not say that a backup failed", { error: error._tag }),
    ),
  );

  const fecharAvisos = Effect.suspend(() => {
    const ids = [atual.avisoId, atual.avisoDaChegada?.id].filter((id) => typeof id === "string");
    return ids.length === 0
      ? Effect.void
      : Effect.forEach(ids, (id) =>
          avisos.atualizar(id, (aviso) => ({ ...aviso, status: "seen" })).pipe(Effect.ignore),
        ).pipe(
          Effect.andThen(
            guardarEstado((antes) => ({ ...antes, avisoId: null, avisoDaChegada: null })),
          ),
        );
  });

  /** A vault that moved here has no backup, and none is coming by itself. */
  const avisarChegada = Effect.fn("JocaCopias.avisarChegada")(
    function* (chegada: string) {
      if (atual.avisoDaChegada?.chegada === chegada) return;
      const aviso = yield* avisos.criar({
        kind: "needsYou",
        ...avisoDaMudanca(yield* lingua),
        urgent: false,
        source: { type: "system" },
      });
      yield* guardarEstado((antes) => ({ ...antes, avisoDaChegada: { chegada, id: aviso.id } }));
    },
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not say that the vault has no backup", { error: error._tag }),
    ),
  );

  const fazer: JocaCopias["Service"]["fazer"] = (input) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        if (atual.corrida?.runId === input.requestId) return yield* estado;
        const lugar = atual.destino;
        const comecou = DateTime.formatIso(yield* DateTime.now);
        yield* guardarEstado((antes) => ({
          ...antes,
          corrida: {
            runId: input.requestId,
            state: "running",
            startedAt: comecou,
            finishedAt: null,
            errorCode: null,
          },
        }));
        const { label } = yield* ambiente.getDescriptor;
        let comCofre: CofreDaqui | null = null;
        const erro = yield* tentar(async () => {
          if (lugar === null) throw new ErroDeCopia("sem-destino", "Choose where to keep copies.");
          comCofre = await criarCopia(NodeCrypto.randomUUID(), comecou, label, lugar);
        }).pipe(
          Effect.as(null),
          Effect.catch((falha) => Effect.succeed(falha)),
        );
        const acabou = DateTime.formatIso(yield* DateTime.now);
        yield* guardarEstado((antes) => ({
          ...antes,
          corrida: {
            runId: input.requestId,
            state: erro === null ? "done" : "failed",
            startedAt: comecou,
            finishedAt: acabou,
            errorCode: erro?.code ?? null,
          },
          ultimaBoa: erro === null ? comecou : antes.ultimaBoa,
          ...(erro === null ? { cofre: comCofre } : {}),
        }));
        if (comCofre !== null) yield* cofre.anotarCopia(comCofre);
        if (erro === null) yield* fecharAvisos;
        else yield* avisarFalha(erro.code);
        return yield* estado;
      }).pipe(Effect.uninterruptible),
    );

  const listar: JocaCopias["Service"]["listar"] = (lugar) =>
    tentar(async () => ({
      copies: (await destinoDe(lugar).listar()).map((copia) => ({
        ref: { ...lugar, name: copia.nome },
        createdAt: copia.criadaEm,
        environmentId: copia.ambiente,
        sizeBytes: copia.tamanho,
      })),
    }));

  const medir: JocaCopias["Service"]["medir"] = tentar(async () => {
    const sections: Array<JocaBackupPreview["sections"][number]> = [];
    let skippedLinks = 0;
    let semCofre = false;
    for (const seccao of seccoes()) {
      const medida = await seccao.medir();
      if (medida === null) {
        semCofre ||= seccao.id === cofre.seccaoDeCopia.id;
        continue;
      }
      skippedLinks += medida.atalhos ?? 0;
      sections.push({ id: seccao.id, items: medida.itens, sizeBytes: medida.bytes });
    }
    return {
      sections,
      sizeBytes: sections.reduce((soma, seccao) => soma + seccao.sizeBytes, 0),
      leftOut: semCofre ? [...FORA_DA_COPIA, "vaultElsewhere" as const] : FORA_DA_COPIA,
      skippedLinks,
    };
  });

  const largarAberta = (id: string) =>
    Effect.promise(async () => {
      const aberta = abertas.get(id);
      abertas.delete(id);
      if (aberta !== undefined) {
        await NodeFSP.rm(aberta.pasta, { recursive: true, force: true }).catch(() => {});
      }
    });

  const abrirCopia = async (input: JocaBackupOpenInput, expiraEm: number) => {
    const pastaAberta = NodePath.join(pasta, "a-abrir", input.requestId);
    await NodeFSP.rm(pastaAberta, { recursive: true, force: true });
    await NodeFSP.mkdir(pastaAberta, { recursive: true, mode: 0o700 });
    try {
      const ficheiro = await destinoDe(input.backupRef).obter(
        input.backupRef.name,
        NodePath.join(pastaAberta, `copia${EXTENSAO}`),
      );
      const aberta = await lerCabecalho(ficheiro).catch((cause: unknown) => {
        throw cause instanceof ErroDeCopia
          ? cause
          : new ErroDeCopia("destino", "That backup is no longer there.");
      });
      const chaveDasCopias = await desembrulhar(aberta.cabecalho.frase, input.phrase);
      if (chaveDasCopias === null) {
        throw new ErroDeCopia("frase", "This phrase does not open the backup.");
      }
      const conhecidas = new Map(seccoes().map((seccao) => [seccao.id, seccao]));
      const conteudo = NodePath.join(pastaAberta, "conteudo");
      const { manifesto, memoria } = await lerCopia({
        ficheiro,
        aberta,
        chave: chaveDaMaquina(chaveDasCopias, aberta.cabecalho.maquina),
        extrairPara: conteudo,
        emMemoria: new Set([...conhecidas.values()].filter((s) => s.soEmMemoria).map((s) => s.id)),
      });
      if (compareSemverVersions(manifesto.app, packageJson.version) > 0) {
        throw new ErroDeCopia(
          "versao",
          `This backup was made by version ${manifesto.app} of the app and this one is ${packageJson.version}. Update the app first.`,
        );
      }
      const preparadas: Array<Aberta["preparadas"][number]> = [];
      for (const { id, versao } of manifesto.seccoes) {
        const seccao = conhecidas.get(id);
        if (seccao === undefined) continue;
        const daSeccao = NodePath.join(conteudo, id);
        if (!seccao.soEmMemoria) await NodeFSP.mkdir(daSeccao, { recursive: true, mode: 0o700 });
        preparadas.push({
          id,
          preparada: await seccao.verificar({
            versao,
            pasta: daSeccao,
            memoria: memoria.get(id) ?? new Map(),
          }),
        });
      }
      abertas.set(input.requestId, {
        ref: input.backupRef,
        pasta: pastaAberta,
        preparadas,
        expiraEm,
        conteudo,
        app: manifesto.app,
        ambiente: EnvironmentId.make(aberta.cabecalho.ambiente),
        maquina: manifesto.maquina,
      });
      const sections = manifesto.seccoes.map(({ id, itens }) => {
        const encontrada = preparadas.find((seccao) => seccao.id === id);
        return {
          id,
          items: itens,
          known: encontrada !== undefined,
          replaces: encontrada?.preparada.substitui === true,
        };
      });
      return {
        requestId: input.requestId,
        createdAt: aberta.cabecalho.criadaEm,
        machine: manifesto.maquina,
        sections,
        needsProof: sections.some((seccao) => seccao.replaces),
      } satisfies JocaBackupOpened;
    } catch (cause) {
      await NodeFSP.rm(pastaAberta, { recursive: true, force: true }).catch(() => {});
      throw cause;
    }
  };

  const abrir: JocaCopias["Service"]["abrir"] = (input) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        for (const id of abertas.keys()) yield* largarAberta(id);
        const expiraEm = (yield* Clock.currentTimeMillis) + ABERTA_EXPIRA_MS;
        return yield* tentar(() => abrirCopia(input, expiraEm));
      }).pipe(Effect.uninterruptible),
    );

  const dizerDoReinicio = Effect.suspend(() => SubscriptionRef.set(reinicio, lerPorReiniciar()));

  const repor: JocaCopias["Service"]["repor"] = (input) =>
    cadeado.withPermits(1)(
      Effect.gen(function* () {
        const feita = repostas.get(input.requestId);
        if (feita !== undefined) return feita;
        const aberta = abertas.get(input.requestId);
        const agora = yield* Clock.currentTimeMillis;
        if (
          aberta === undefined ||
          !mesmaRef(aberta.ref, input.backupRef) ||
          aberta.expiraEm <= agora
        ) {
          return yield* new JocaBackupError({
            code: "interrupted",
            detail: "Open the backup again with the phrase.",
          });
        }
        if (aberta.preparadas.some(({ preparada }) => preparada.substitui)) {
          if (!input.replace) {
            return yield* new JocaBackupError({
              code: "conflict",
              detail: "There is something here that the backup would replace.",
            });
          }
          yield* cofre.exigirProva(input.proof, "restore", input.requestId);
        }
        const quando = DateTime.formatIso(DateTime.makeUnsafe(agora));
        const id = `${quando.replace(/[:.]/g, "-")}-${NodeCrypto.randomUUID().slice(0, 8)}`;
        yield* tentar(() =>
          prepararReposicao(pastas, aberta.preparadas, { agora: quando, id }),
        ).pipe(Effect.ensuring(largarAberta(input.requestId)), Effect.ensuring(dizerDoReinicio));
        const resultado = { sections: aberta.preparadas.map(({ id }) => id), restartNeeded: true };
        // Only the last one still waits: an earlier one asked again is not «done».
        repostas.clear();
        repostas.set(input.requestId, resultado);
        return resultado;
      }).pipe(Effect.uninterruptible),
    );

  const desistir: JocaCopias["Service"]["desistir"] = cadeado.withPermits(1)(
    tentar(() => desistirDaReposicao(pasta)).pipe(
      Effect.tap(() => Effect.sync(() => repostas.clear())),
      Effect.ensuring(dizerDoReinicio),
      Effect.andThen(estado),
      Effect.uninterruptible,
    ),
  );

  /** Once, for a start that could not put the copy in: the person may be anywhere in the app. */
  const dizerQueFalhou = Effect.gen(function* () {
    const falha = yield* Effect.promise(() => lerFalha(pasta));
    if (falha === null || falha.avisada) return;
    yield* avisos.criar({
      kind: "needsYou",
      ...avisoDaReposicao(yield* lingua, falha),
      urgent: false,
      source: { type: "system" },
    });
    yield* tentar(() => falhaAvisada(pasta, falha));
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not say that a restore failed", { error: error._tag }),
    ),
  );

  const arrancar = Effect.gen(function* () {
    if (atual.cofre != null) yield* cofre.anotarCopia(atual.cofre);
    yield* Effect.promise(async () => {
      for (const nome of ["a-abrir", "a-fazer", A_PREPARAR, A_LARGAR]) {
        await NodeFSP.rm(NodePath.join(pasta, nome), { recursive: true, force: true }).catch(
          () => {},
        );
      }
    });
    yield* dizerQueFalhou;
    const { corrida } = atual;
    if (corrida?.state === "running") {
      yield* guardarEstado((antes) => ({
        ...antes,
        corrida: { ...corrida, state: "failed", errorCode: "interrupted" },
      })).pipe(Effect.ignore);
    }
  });

  const varrer = Effect.gen(function* () {
    const agora = yield* Clock.currentTimeMillis;
    for (const [id, aberta] of abertas) if (aberta.expiraEm <= agora) yield* largarAberta(id);
    const daqui = yield* cofre.cofreDaqui;
    const porCopiar = daqui?.chegada != null && !mesmoCofre(atual.cofre ?? null, daqui);
    if (!atual.diaria || atual.destino === null) {
      if (porCopiar) yield* avisarChegada(daqui.chegada);
      return;
    }
    const ultima = atual.ultimaBoa === null ? 0 : Date.parse(atual.ultimaBoa);
    const tentada = atual.corrida === null ? 0 : Date.parse(atual.corrida.startedAt);
    // A time in the future is a clock that was wrong: it must not stop the copies until then.
    const haMenosDe = (quando: number, ms: number) => agora >= quando && agora - quando < ms;
    if ((!porCopiar && haMenosDe(ultima, DIA_MS)) || haMenosDe(tentada, REPETIR_MS)) return;
    yield* fazer({ requestId: NodeCrypto.randomUUID() });
  }).pipe(
    Effect.catch((error) => Effect.logWarning("JOCA daily backup failed", { code: error.code })),
  );

  const abertaAinda: JocaCopias["Service"]["aberta"] = Effect.fn("JocaCopias.aberta")(
    function* (requestId) {
      const aberta = abertas.get(requestId);
      if (aberta === undefined || aberta.expiraEm <= (yield* Clock.currentTimeMillis)) {
        return yield* new JocaBackupError({
          code: "interrupted",
          detail: "Open the backup again with the phrase.",
        });
      }
      return aberta;
    },
  );

  return JocaCopias.of({
    aberta: abertaAinda,
    estado,
    porReiniciar: Effect.sync(lerPorReiniciar),
    mudancasDoReinicio: SubscriptionRef.changes(reinicio),
    configurar,
    fazer,
    listar,
    medir,
    abrir,
    repor,
    desistir,
    largar: Effect.fn("JocaCopias.largar")(function* (id) {
      yield* cadeado.withPermits(1)(largarAberta(id));
      return yield* estado;
    }),
    arrancar,
    varrer,
  });
});

export const layer = Layer.effect(JocaCopias, make());
