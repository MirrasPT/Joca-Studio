import type {
  EnvironmentId,
  JocaMemoryFolderSetInput,
  JocaMemoryOperation,
  JocaMemoryScope,
  JocaMemoryUndoInput,
} from "@t3tools/contracts";

import { correr, type Resultado } from "../avisos/rpc";
import { memoryCommands } from "./comandos";
import { memorySync } from "./sincronizar";

export interface AlvoDaMemoria {
  readonly environmentId: EnvironmentId;
  readonly scope: JocaMemoryScope;
}

/** What changed here goes to the other machines at once. */
const eLeva = async <A>(pedido: Promise<Resultado<A>>): Promise<Resultado<A>> => {
  const resultado = await pedido;
  if (resultado._tag === "Success") void memorySync.run();
  return resultado;
};

export const lerAmbito = ({ environmentId, scope }: AlvoDaMemoria) =>
  correr(memoryCommands.read, environmentId, { scope });
export const mudarAmbito = (
  { environmentId, scope }: AlvoDaMemoria,
  operation: JocaMemoryOperation,
  /** Only when the person was asked: without it, what looks like a password waits for them. */
  keepVersions?: boolean,
) =>
  eLeva(
    correr(memoryCommands.apply, environmentId, {
      target: scope.type === "global" ? "owner" : "notes",
      scope,
      operations: [operation],
      ...(keepVersions === undefined ? {} : { keepVersions }),
    }),
  );
export const decidirNoAmbito = (
  { environmentId, scope }: AlvoDaMemoria,
  id: string,
  approve: boolean,
) => eLeva(correr(memoryCommands.decide, environmentId, { scope, id, approve }));
export const largarPorJuntar = (
  { environmentId, scope }: AlvoDaMemoria,
  id: string,
  others?: ReadonlyArray<string>,
) => eLeva(correr(memoryCommands.dropLeft, environmentId, { scope, id, others }));
export const lerHistorico = ({ environmentId, scope }: AlvoDaMemoria) =>
  correr(memoryCommands.history, environmentId, { scope });
export const reporVersao = ({ environmentId, scope }: AlvoDaMemoria, versionId: string) =>
  eLeva(correr(memoryCommands.restore, environmentId, { scope, versionId }));
export const apagarVersao = ({ environmentId, scope }: AlvoDaMemoria, versionId: string) =>
  eLeva(correr(memoryCommands.deleteVersion, environmentId, { scope, versionId }));
export const naoESegredo = ({ environmentId, scope }: AlvoDaMemoria, versionId: string) =>
  eLeva(correr(memoryCommands.notSecret, environmentId, { scope, versionId }));
export const desfazerNoChat = (environmentId: EnvironmentId, input: JocaMemoryUndoInput) =>
  eLeva(correr(memoryCommands.undo, environmentId, input));
export const lerAEspera = (environmentId: EnvironmentId) =>
  correr(memoryCommands.waiting, environmentId, {});
export const lerPasta = (environmentId: EnvironmentId) =>
  correr(memoryCommands.folderRead, environmentId, {});
export const resolverPasta = (environmentId: EnvironmentId, keep: "app" | "file") =>
  eLeva(correr(memoryCommands.folderSettle, environmentId, { keep }));
export const ligarPasta = (environmentId: EnvironmentId, input: JocaMemoryFolderSetInput) =>
  eLeva(correr(memoryCommands.folderSet, environmentId, input));
