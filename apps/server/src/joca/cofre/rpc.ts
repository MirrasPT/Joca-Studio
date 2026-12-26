// Joca Studio — o que as apps pedem ao cofre e às cópias, além do que já estava em `rpcDoCofre`.
import {
  type JocaBackupConfigureInput,
  JocaBackupError,
  type JocaBackupPlace,
  type JocaBackupOpenInput,
  type JocaBackupRestoreCancelInput,
  type JocaBackupRestoreInput,
  type JocaBackupRunInput,
  type JocaRecoveryConfirmInput,
  type JocaRecoveryStartInput,
  type JocaVaultChallengeInput,
  type JocaVaultChangeMarkInput,
  JocaVaultError,
  type JocaVaultImportApplyInput,
  type JocaVaultImportPlanInput,
  type JocaVaultItemRemoveInput,
  type JocaVaultItemRevealInput,
  type JocaVaultItemSaveInput,
  type JocaVaultMoveCancelInput,
  type JocaVaultMoveExpectInput,
  type JocaVaultMoveInput,
  type JocaVaultVersionInput,
  type JocaVaultVersionRevealInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { JocaCopias } from "../copias/JocaCopias.ts";
import { JocaCofre } from "./tipos.ts";

const SEM_COFRE = new JocaVaultError({
  reason: "unavailable",
  detail: "The vault is not available on this server.",
});
const SEM_COPIAS = new JocaBackupError({
  code: "failed",
  detail: "Backups are not available on this server.",
});

export const handlers = Effect.gen(function* () {
  const cofre = Option.getOrUndefined(yield* Effect.serviceOption(JocaCofre));
  const copias = Option.getOrUndefined(yield* Effect.serviceOption(JocaCopias));
  const comCofre = <A>(run: (servico: JocaCofre["Service"]) => Effect.Effect<A, JocaVaultError>) =>
    cofre === undefined ? Effect.fail(SEM_COFRE) : run(cofre);
  const comCopias = <A, E>(run: (servico: JocaCopias["Service"]) => Effect.Effect<A, E>) =>
    copias === undefined ? Effect.fail(SEM_COPIAS) : run(copias);
  const orchestrator = Option.getOrUndefined(yield* Effect.serviceOption(OrchestratorV2));
  /** The messages that waited out the restart go on. */
  const retomarFilas =
    orchestrator === undefined
      ? Effect.void
      : orchestrator.resumeQueuedRuns.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not go on with the queued messages", { cause }),
          ),
        );
  return {
    [WS_METHODS.jocaVaultChallenge]: (input: JocaVaultChallengeInput) =>
      comCofre((servico) => servico.pedirProva(input)),
    [WS_METHODS.jocaRecoveryStart]: (input: JocaRecoveryStartInput) =>
      comCofre((servico) => servico.comecarRecuperacao(input)),
    [WS_METHODS.jocaRecoveryConfirm]: (input: JocaRecoveryConfirmInput) =>
      comCofre((servico) => servico.confirmarRecuperacao(input)),
    [WS_METHODS.jocaVaultMove]: (input: JocaVaultMoveInput) =>
      comCofre((servico) => servico.mudar(input)),
    [WS_METHODS.jocaVaultMoveExpect]: (input: JocaVaultMoveExpectInput) =>
      comCofre((servico) => servico.esperarMudanca(input)),
    [WS_METHODS.jocaVaultMoveCancel]: (input: JocaVaultMoveCancelInput) =>
      comCofre((servico) => servico.cancelarMudanca(input)),
    [WS_METHODS.jocaVaultChangeMark]: (input: JocaVaultChangeMarkInput) =>
      comCofre((servico) => servico.marcarTroca(input)),
    [WS_METHODS.jocaVaultItemsList]: () => comCofre((servico) => servico.itens),
    [WS_METHODS.jocaVaultItemSave]: (input: JocaVaultItemSaveInput) =>
      comCofre((servico) => servico.guardarItem(input)),
    [WS_METHODS.jocaVaultItemRemove]: (input: JocaVaultItemRemoveInput) =>
      comCofre((servico) => servico.apagarItem(input.id)),
    [WS_METHODS.jocaVaultItemReveal]: (input: JocaVaultItemRevealInput) =>
      comCofre((servico) => servico.mostrarItem(input)),
    [WS_METHODS.jocaVaultImportPlan]: (input: JocaVaultImportPlanInput) =>
      comCofre((servico) => servico.planearImportacao(input)),
    [WS_METHODS.jocaVaultImportApply]: (input: JocaVaultImportApplyInput) =>
      comCofre((servico) => servico.importar(input)),
    [WS_METHODS.jocaVaultAsideList]: () => comCofre((servico) => servico.postosDeLado),
    [WS_METHODS.jocaVaultVersions]: () => comCofre((servico) => servico.versoes),
    [WS_METHODS.jocaVaultVersionReveal]: (input: JocaVaultVersionRevealInput) =>
      comCofre((servico) => servico.verVersao(input)),
    [WS_METHODS.jocaVaultVersionRestore]: (input: JocaVaultVersionInput) =>
      comCofre((servico) => servico.reporVersao(input)),
    [WS_METHODS.jocaBackupStatus]: () => comCopias((servico) => servico.estado),
    [WS_METHODS.jocaBackupConfigure]: (input: JocaBackupConfigureInput) =>
      comCopias((servico) => servico.configurar(input)),
    [WS_METHODS.jocaBackupRun]: (input: JocaBackupRunInput) =>
      comCopias((servico) => servico.fazer(input)),
    [WS_METHODS.jocaBackupList]: (input: JocaBackupPlace) =>
      comCopias((servico) => servico.listar(input)),
    [WS_METHODS.jocaBackupPreview]: () => comCopias((servico) => servico.medir),
    [WS_METHODS.jocaBackupOpen]: (input: JocaBackupOpenInput) =>
      comCopias((servico) => servico.abrir(input)),
    [WS_METHODS.jocaBackupRestore]: (input: JocaBackupRestoreInput) =>
      comCopias((servico) => servico.repor(input)),
    [WS_METHODS.jocaBackupRestoreDrop]: () =>
      comCopias((servico) => servico.desistir).pipe(Effect.tap(retomarFilas)),
    [WS_METHODS.jocaBackupRestoreCancel]: (input: JocaBackupRestoreCancelInput) =>
      comCopias((servico) => servico.largar(input.requestId)),
  };
});

/** The vault and the backups come with `JocaCofreMotor.layerServicos`, built once per server. */
export const services = Layer.empty;
