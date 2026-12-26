import type {
  EnvironmentId,
  JocaMemoryApplyInput,
  JocaMemoryDecideInput,
  JocaMemoryScope,
} from "@t3tools/contracts";

import { memoryCommands } from "../../memoria/comandos";
import { correr, correrEm, type Resultado } from "../avisos/rpc";
import { memorySync } from "../../memoria/sincronizar";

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

export const lerMemoria = (alvo?: AlvoDaMemoria) =>
  alvo === undefined
    ? correr(memoryCommands.read, {})
    : correrEm(alvo.environmentId, memoryCommands.read, { scope: alvo.scope });
export const aplicarNaMemoria = (input: JocaMemoryApplyInput, alvo?: AlvoDaMemoria) =>
  eLeva(
    alvo === undefined
      ? correr(memoryCommands.apply, input)
      : correrEm(alvo.environmentId, memoryCommands.apply, {
          scope: alvo.scope,
          operations: input.operations,
          ...(input.keepVersions === undefined ? {} : { keepVersions: input.keepVersions }),
        }),
  );
export const decidirPendente = (
  input: Pick<JocaMemoryDecideInput, "id" | "approve">,
  alvo?: AlvoDaMemoria,
) =>
  eLeva(
    alvo === undefined
      ? correr(memoryCommands.decide, input)
      : correrEm(alvo.environmentId, memoryCommands.decide, { ...input, scope: alvo.scope }),
  );
export const largarPorJuntar = (
  { environmentId, scope }: AlvoDaMemoria,
  id: string,
  others?: ReadonlyArray<string>,
) => eLeva(correrEm(environmentId, memoryCommands.dropLeft, { scope, id, others }));
export const lerAEspera = (environmentId: EnvironmentId) =>
  correrEm(environmentId, memoryCommands.waiting, {});
export const lerHistorico = ({ environmentId, scope }: AlvoDaMemoria) =>
  correrEm(environmentId, memoryCommands.history, { scope });
export const reporVersao = ({ environmentId, scope }: AlvoDaMemoria, versionId: string) =>
  eLeva(correrEm(environmentId, memoryCommands.restore, { scope, versionId }));
export const apagarVersao = ({ environmentId, scope }: AlvoDaMemoria, versionId: string) =>
  eLeva(correrEm(environmentId, memoryCommands.deleteVersion, { scope, versionId }));
export const naoESegredo = ({ environmentId, scope }: AlvoDaMemoria, versionId: string) =>
  eLeva(correrEm(environmentId, memoryCommands.notSecret, { scope, versionId }));
