import {
  JocaAssistantsError,
  type JocaAssistantCreateInput,
  type JocaAssistantDeleteInput,
  type JocaAssistantFromBackupInput,
  type JocaAssistantsInBackupInput,
  type JocaAssistantImageSetInput,
  type JocaAssistantImportEndInput,
  type JocaAssistantLeaveInput,
  type JocaAssistantMoveInput,
  type JocaAssistantReceiveInput,
  type JocaAssistantSkillsReadInput,
  type JocaAssistantsSnapshot,
  type JocaAssistantSkillsSetInput,
  type JocaAssistantUpdateInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import { type CopiaAberta, JocaCopias } from "../copias/JocaCopias.ts";
import { forkParked } from "../../serverActivation.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { cuidarDaCopiaDaBase, lerCopiaDaBase } from "./copiaDaBase.ts";
import * as JocaGestao from "./gestao.ts";
import * as JocaImportacao from "./importar.ts";
import {
  fazerPacote,
  fonteDaCopia,
  type FonteDoPacote,
  lerPacote,
  listarDaFonte,
  type Pacote,
} from "./pacote.ts";
import * as JocaPassagem from "./passar.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import * as JocaSkills from "./skills.ts";

const FORA_DE_ALCANCE = new JocaAssistantsError({
  reason: "invalid",
  detail: "Open the backup again with the phrase.",
});

export const handlers = Effect.gen(function* () {
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const gestao = yield* JocaGestao.JocaAssistentesGestao;
  const skills = yield* JocaSkills.JocaSkillsDoAssistente;
  const importacao = yield* JocaImportacao.JocaImportacao;
  const passagem = yield* JocaPassagem.JocaPassagem;
  const copias = Option.getOrUndefined(yield* Effect.serviceOption(JocaCopias));
  /** Reads the copy the person opened with the phrase. */
  const naCopia = Effect.fn("jocaAssistantInBackup")(
    function* <A>(
      requestId: string,
      ler: (fonte: FonteDoPacote, copia: CopiaAberta) => Promise<A>,
    ) {
      if (copias === undefined) return yield* FORA_DE_ALCANCE;
      const aberta = yield* copias.aberta(requestId);
      return yield* Effect.tryPromise({
        try: async () => ler(await fonteDaCopia(aberta.conteudo), aberta),
        catch: () => FORA_DE_ALCANCE,
      });
    },
    Effect.tapError(() => Effect.logWarning("An opened backup could not be read")),
    Effect.mapError(() => FORA_DE_ALCANCE),
  );
  const disco = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig
  >();
  const comDisco = Effect.provideContext(disco);
  /** Brings a package in, and says what of it stayed behind where it was made. */
  const chegar = (pacote: Pacote, opcoes?: { readonly fechado: boolean }) =>
    passagem.receber(pacote, opcoes).pipe(
      Effect.map((assistantId) => ({
        assistantId,
        ...(pacote.deFora === undefined ? {} : { leftOut: pacote.deFora }),
      })),
    );
  const lerSkills = (input: JocaAssistantSkillsReadInput) =>
    skills.lerComOrigem(input.assistantId).pipe(Effect.map((lista) => ({ skills: lista })));
  return {
    [WS_METHODS.jocaAssistantsSubscribe]: () =>
      assistentes.mudancas.pipe(
        Stream.mapEffect((retrato) =>
          comDisco(lerCopiaDaBase).pipe(
            Effect.map((databaseCopy): JocaAssistantsSnapshot => ({ ...retrato, databaseCopy })),
          ),
        ),
      ),
    [WS_METHODS.jocaAssistantCreate]: (input: JocaAssistantCreateInput) =>
      gestao.criar(input).pipe(Effect.map((assistant) => ({ assistant }))),
    [WS_METHODS.jocaAssistantUpdate]: (input: JocaAssistantUpdateInput) =>
      gestao
        .atualizar(input.assistantId, input.baseRevision, input.patch)
        .pipe(Effect.map((assistant) => ({ assistant }))),
    [WS_METHODS.jocaAssistantImageSet]: (input: JocaAssistantImageSetInput) =>
      gestao
        .definirImagem(input.assistantId, input.image)
        .pipe(Effect.map((assistant) => ({ assistant }))),
    [WS_METHODS.jocaAssistantDelete]: (input: JocaAssistantDeleteInput) =>
      gestao
        .apagar(input.assistantId, input.confirmName)
        .pipe(Effect.map((keptFolder) => ({ keptFolder }))),
    [WS_METHODS.jocaAssistantImportRetry]: () =>
      importacao.repetir.pipe(Effect.map((estado) => ({ import: estado }))),
    [WS_METHODS.jocaAssistantImportEnd]: (input: JocaAssistantImportEndInput) =>
      importacao.encerrar(input.decision).pipe(Effect.map((estado) => ({ import: estado }))),
    [WS_METHODS.jocaAssistantSkillsRead]: lerSkills,
    [WS_METHODS.jocaAssistantLeave]: (input: JocaAssistantLeaveInput) =>
      passagem.sair(input).pipe(Effect.map((pacote) => ({ package: pacote }))),
    [WS_METHODS.jocaAssistantReceive]: (input: JocaAssistantReceiveInput) =>
      lerPacote(input.package).pipe(
        // The reason only: a cause would quote the assistant.
        Effect.tapError(() => Effect.logWarning("An assistant package did not read")),
        Effect.mapError(
          () =>
            new JocaAssistantsError({
              reason: "invalid",
              detail: "That does not read as an assistant.",
            }),
        ),
        Effect.flatMap((pacote) => chegar(pacote, { fechado: true })),
      ),
    [WS_METHODS.jocaAssistantMoveRead]: ({ assistantId }: JocaAssistantMoveInput) =>
      passagem.estado(assistantId).pipe(
        Effect.map(({ passagem, here }) => {
          if (passagem === null) return { move: null, here };
          const { environment, routines, ...move } = passagem;
          return {
            move: {
              ...move,
              ...(environment === undefined ? {} : { environmentId: environment }),
              routines: routines.length,
            },
            here,
          };
        }),
      ),
    [WS_METHODS.jocaAssistantRoutinesStop]: (input: JocaAssistantLeaveInput) =>
      passagem.parar(input).pipe(Effect.as({})),
    [WS_METHODS.jocaAssistantRoutinesStart]: ({ assistantId }: JocaAssistantMoveInput) =>
      passagem.ligarRotinas(assistantId),
    [WS_METHODS.jocaAssistantsInBackup]: Effect.fn("jocaAssistantsInBackup")(function* ({
      requestId,
    }: JocaAssistantsInBackupInput) {
      const la = yield* naCopia(requestId, (fonte) => listarDaFonte(fonte));
      const aqui = yield* assistentes.listar;
      return {
        assistants: yield* Effect.forEach(la, (assistente) =>
          aqui.some(({ id }) => id === assistente.id)
            ? // One that left from here can come back over itself.
              passagem.estado(assistente.id).pipe(
                Effect.map(({ passagem }) => ({
                  ...assistente,
                  here: passagem?.kind !== "left",
                })),
              )
            : Effect.succeed({ ...assistente, here: false }),
        ),
      };
    }),
    [WS_METHODS.jocaAssistantFromBackup]: ({
      requestId,
      assistantId,
    }: JocaAssistantFromBackupInput) =>
      naCopia(requestId, (fonte, { app, ambiente, maquina }) =>
        fazerPacote(fonte, assistantId, { app, ambiente, maquina }),
      ).pipe(Effect.flatMap((pacote) => chegar(pacote))),
    [WS_METHODS.jocaAssistantSkillsSet]: Effect.fn("jocaAssistantSkillsSet")(function* (
      input: JocaAssistantSkillsSetInput,
    ) {
      yield* Effect.forEach(input.remove ?? [], (nome) => skills.retirar(input.assistantId, nome), {
        discard: true,
      });
      yield* Effect.forEach(input.add ?? [], (origem) => skills.juntar(input.assistantId, origem), {
        discard: true,
      });
      return yield* lerSkills(input);
    }),
  };
});

const layerArranque = Layer.effectDiscard(
  Effect.gen(function* () {
    const gestao = yield* JocaGestao.JocaAssistentesGestao;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* forkParked(gestao.retomar);
    yield* forkParked(
      cuidarDaCopiaDaBase.pipe(
        Effect.provideService(JocaAssistentes.JocaAssistentes, assistentes),
        Effect.andThen(assistentes.publicarMudanca),
        Effect.repeat(Schedule.spaced("1 day")),
      ),
    );
  }),
).pipe(Layer.provide(JocaAvisos.layer));

export const services = layerArranque.pipe(
  Layer.provideMerge(
    JocaPassagem.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          JocaAssistentes.layer,
          JocaGestao.layer,
          JocaSkills.layer,
          JocaImportacao.layer,
        ),
      ),
    ),
  ),
);
