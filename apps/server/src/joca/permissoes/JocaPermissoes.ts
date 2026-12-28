/**
 * What an assistant's chats still answer to besides their access mode: «stop everything», the
 * accounts the person lets each assistant use, and what it may never take from the vault.
 */
import {
  type AssistantId,
  CommandId,
  type EnvironmentId,
  JocaPermission,
  type JocaPermissionPeerInput,
  type JocaPermissionPeerResult,
  JocaPermissionError,
  type JocaPermissionSetInput,
  type JocaPermissionsSnapshot,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { limparSegredos } from "../assistente/reg/segredos.ts";
import {
  JocaRegisto,
  type PedidoAoTravao,
  type VereditoDoTravao,
} from "../assistente/reg/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { abrirInteiros } from "../avisos/inteiros.ts";
import { guardarParaORetomar } from "../copias/espera.ts";
import { linguaDaPessoa } from "../gasto/frases.ts";
import { parouLonge } from "./casaLonge.ts";
import { eDoCofre, oQueQuerDoCofre, soLe } from "./chamada.ts";
import { MOTIVO_COFRE_NUNCA, MOTIVO_SUSPENSO } from "./frases.ts";

/** «Fora»: nothing to say about this call. The chat's own access mode decides it. */
export type Avaliacao = VereditoDoTravao | { readonly _tag: "Fora" };

export class JocaPermissoes extends Context.Service<
  JocaPermissoes,
  {
    /** Refuses while everything is stopped, and what the person never allows from the vault. */
    readonly avaliar: (pedido: PedidoAoTravao) => Effect.Effect<Avaliacao, JocaPermissionError>;
    readonly ler: (
      assistantId?: AssistantId,
    ) => Effect.Effect<JocaPermissionsSnapshot, JocaPermissionError>;
    /** The current snapshot first, then one after each change. */
    readonly mudancas: (
      assistantId?: AssistantId,
    ) => Stream.Stream<JocaPermissionsSnapshot, JocaPermissionError>;
    /** Only ever called for a person: no tool reaches this or `suspender`. */
    readonly definir: (
      input: JocaPermissionSetInput & { readonly by: string },
    ) => Effect.Effect<ReadonlyArray<JocaPermission>, JocaPermissionError>;
    readonly suspender: (
      suspended: boolean,
      by: string,
    ) => Effect.Effect<{ readonly suspendedAt: string | null }, JocaPermissionError>;
    readonly suspensoEm: Effect.Effect<string | null, JocaPermissionError>;
    /** The variables of the accounts this assistant may not use, emptied. */
    readonly ambienteDasContas: (
      assistantId: AssistantId | null,
    ) => Effect.Effect<Record<string, Redacted.Redacted<string>>, JocaPermissionError>;
    /** Someone else's text told the assistant what to do. Tells the person; changes nothing. */
    readonly avisarDeOrdem: (input: {
      readonly assistantId: AssistantId;
      readonly threadId: ThreadId;
      readonly source: string;
      readonly summary: string;
    }) => Effect.Effect<void>;
    /** Closes what 1.1.3 and before left waiting for an answer: nothing waits for one any more. */
    readonly fecharAntigos: Effect.Effect<void>;
    /** Answers a linked machine from before 1.1.4, which still asks here before it acts. */
    readonly deLonge: (
      pergunta: JocaPermissionPeerInput,
    ) => Effect.Effect<JocaPermissionPeerResult, JocaPermissionError>;
  }
>()("t3/joca/permissoes/JocaPermissoes") {}

const FORA: Avaliacao = { _tag: "Fora" };
const bloquear = (motivo: string): Avaliacao => ({ _tag: "Bloquear", motivo });

const decodePermissions = Schema.decodeUnknownEffect(Schema.Array(JocaPermission));

/** How long an answer about «stop everything» on the assistant's machine is good for. */
const COM_CASA_MS = 3_000;
/** A machine that did not answer is not asked again at every step. */
const SEM_CASA_MS = 10_000;
/** A call does not wait longer than this for that answer. */
const SABER_SE_PAROU_MS = 3_000;

const semResposta = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((cause) => Effect.logError("The permissions database failed", { cause })),
    Effect.mapError(
      () => new JocaPermissionError({ reason: "io", detail: "Could not read the permissions." }),
    ),
  );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const registo = yield* JocaRegisto;
  const settings = yield* ServerSettings.ServerSettingsService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const inteiros = yield* abrirInteiros;
  const changes = yield* PubSub.sliding<void>(1);
  const cadeado = yield* Semaphore.make(1);
  const lingua = settings.getSettings.pipe(
    Effect.map(linguaDaPessoa),
    Effect.orElseSucceed(() => "en" as const),
  );

  const novoId = random.uuidV4().pipe(Effect.orDie);
  const agora = Clock.currentTimeMillis;
  const agoraIso = Effect.map(DateTime.now, DateTime.formatIso);
  const publicar = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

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

  const suspensoEm = sql<{ suspendedAt: string | null }>`
    SELECT suspended_at AS "suspendedAt" FROM assistants_control
  `.pipe(
    Effect.map(([linha]) => linha?.suspendedAt ?? null),
    semResposta,
  );

  /**
   * «Stop everything» pressed where the assistant lives also stops what it does here. A machine
   * that does not answer changes nothing: it stays as it was last heard.
   */
  const paradosLonge = new Map<EnvironmentId, { readonly ate: number; readonly parado: boolean }>();
  const paradoLonge = Effect.fnUntraced(function* (casa: EnvironmentId, assistantId: AssistantId) {
    const milis = yield* agora;
    const antes = paradosLonge.get(casa);
    if (antes !== undefined && antes.ate > milis) return antes.parado;
    // Whoever comes meanwhile goes by what is known, instead of asking as well.
    paradosLonge.set(casa, { ate: milis + SEM_CASA_MS, parado: antes?.parado ?? false });
    const agoraLa = yield* parouLonge(casa, assistantId).pipe(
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

  const avaliar: JocaPermissoes["Service"]["avaliar"] = Effect.fn("JocaPermissoes.avaliar")(
    function* (pedido) {
      if (soLe(pedido)) return FORA;
      const autoridade = yield* assistentes.autoridadeDoFio(pedido.threadId);
      if (autoridade.tipo === "nenhuma") return FORA;
      const { assistantId, environmentId } = autoridade;
      const parado =
        (yield* suspensoEm) !== null ||
        (assistantId !== null &&
          environmentId !== null &&
          (yield* paradoLonge(environmentId, assistantId)));
      if (parado) return bloquear(MOTIVO_SUSPENSO);
      if (!eDoCofre(pedido) || assistantId === null || environmentId !== null) return FORA;
      const { alvo } = oQueQuerDoCofre(pedido, "en");
      // Only a «never» counts: what 1.1.3 and before allowed for good is asked again.
      const nunca = (yield* permissoesDe(assistantId)).some(
        ({ capability, target, effect }) =>
          capability === "access" && effect === "deny" && [alvo, "vault", "*"].includes(target),
      );
      return nunca ? bloquear(MOTIVO_COFRE_NUNCA) : FORA;
    },
    semResposta,
  );

  const ler: JocaPermissoes["Service"]["ler"] = Effect.fn("JocaPermissoes.ler")(
    // No request is ever open. An app from before 1.1.4 offers no YOLO mode without `yolo`.
    (assistantId) =>
      Effect.map(permissoesDe(assistantId), (permissions) => ({ permissions, requests: [] })),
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
    function* ({ assistantId, capability, target, effect, by }) {
      yield* assistentes.obter(assistantId).pipe(
        Effect.mapError(
          (error) =>
            new JocaPermissionError({
              reason: error.reason === "not-found" ? "not-found" : "io",
              detail: error.detail,
            }),
        ),
      );
      const momento = yield* agoraIso;
      yield* cadeado.withPermits(1)(
        sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              UPDATE assistant_permissions SET revoked_by = ${by}, revoked_at = ${momento}
              WHERE assistant_id = ${assistantId} AND capability = ${capability}
                AND target = ${target} AND revoked_at IS NULL
            `;
            if (effect === "ask") return;
            yield* sql`
              INSERT INTO assistant_permissions (
                permission_id, assistant_id, capability, target, effect, source, request_id,
                granted_by, granted_at
              ) VALUES (
                ${yield* novoId}, ${assistantId}, ${capability}, ${target}, ${effect}, 'settings',
                ${null}, ${by}, ${momento}
              )
            `;
          }),
        ),
      );
      const pt = (yield* lingua) === "pt";
      yield* registo.registar({
        origin: { type: "owner" },
        kind: "rule",
        action: `${
          effect === "allow"
            ? pt
              ? "Passou a poder usar"
              : "May now use"
            : pt
              ? "Deixou de poder usar"
              : "May no longer use"
        } ${target}`,
        actionKind: null,
        result: "ok",
        assistantId,
      });
      yield* publicar;
      // A running agent already holds the account's key.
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
      const momento = yield* agoraIso;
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
    yield* registo.registar({
      origin: { type: "chat", threadId, title: "" },
      kind: "rule",
      action: acao,
      actionKind: null,
      result: "blocked",
      threadId,
      assistantId,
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

  const fecharAntigos: JocaPermissoes["Service"]["fecharAntigos"] = Effect.gen(function* () {
    const linhas = yield* sql<{ id: string; noticeId: string | null }>`
      UPDATE assistant_permission_requests SET state = 'expired'
      WHERE state IN ('open', 'approved')
      RETURNING request_id AS id, notice_id AS "noticeId"
    `;
    if (linhas.length === 0) return;
    yield* inteiros.esquecer(linhas.map(({ id }) => id));
    for (const noticeId of new Set(linhas.flatMap((linha) => linha.noticeId ?? []))) {
      yield* avisos
        .atualizar(noticeId, (aviso) =>
          aviso.status === "open" ? { ...aviso, status: "expired" } : aviso,
        )
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not close an old permission notice", { noticeId, cause }),
          ),
        );
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not close the old permission requests", { cause }),
    ),
    Effect.withSpan("JocaPermissoes.fecharAntigos"),
  );

  const deLonge: JocaPermissoes["Service"]["deLonge"] = Effect.fn("JocaPermissoes.deLonge")(
    function* (
      pergunta,
    ): Effect.fn.Return<
      JocaPermissionPeerResult,
      Effect.Error<typeof suspensoEm> | Effect.Error<ReturnType<typeof permissoesDe>>
    > {
      switch (pergunta.op) {
        case "read":
          return {
            op: "read",
            suspended: (yield* suspensoEm) !== null,
            minimalApprovals: true,
            permissions: (yield* permissoesDe(pergunta.assistantId)).filter(
              ({ effect, target }) => effect === "deny" || target === "*",
            ),
            // In that mode 1.1.3 asks for payments alone.
            ...(pergunta.launcherThreadId === undefined ? {} : { yolo: true }),
            known: pergunta.contacts.map(() => true),
          };
        case "spend":
          return { op: "spend", spent: false };
        case "release":
          return { op: "release" };
        // Nobody is asked here: that machine refuses the call, and its agent goes on without it.
        case "ask":
          return { op: "ask", request: null };
        case "answers":
          return {
            op: "answers",
            answers: pergunta.requestIds.map((id) => ({ id, answer: "expired" })),
          };
      }
    },
    semResposta,
  );

  return JocaPermissoes.of({
    avaliar,
    ler,
    mudancas,
    definir,
    suspender,
    suspensoEm,
    ambienteDasContas,
    avisarDeOrdem,
    fecharAntigos,
    deLonge,
  });
});

export const layer = Layer.effect(JocaPermissoes, make);
