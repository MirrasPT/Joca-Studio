// Joca Studio — U3: o «Import from» lê os cookies e as palavras-passe em dois IPC seguidos, com a
// mesma chave do macOS (relatório U3 §2.1). A chave derivada fica 2 min em memória para a Keychain
// não perguntar duas vezes; ao fim é zerada. Quem a recebe leva uma cópia e pode zerá-la.
import * as Effect from "effect/Effect";

import { type ChromiumKeyRequest, resolveChromiumKeys } from "./ChromiumKeys.ts";

// minimo: janela fixa, chega para os passos do mesmo assistente; não se renova com o uso.
const JANELA = "2 minutes";
const recentes = new Map<string, Buffer>();

export const resolverChavesRecentes = Effect.fn("BrowserImport.resolverChavesRecentes")(function* (
  request: ChromiumKeyRequest,
) {
  if (request.platform !== "darwin" || !request.keychainService || !request.keychainAccount) {
    return yield* resolveChromiumKeys(request);
  }
  const id = `${request.keychainService}\n${request.keychainAccount}`;
  const recente = recentes.get(id);
  if (recente) return { cbcV10: Buffer.from(recente) };
  const keys = yield* resolveChromiumKeys(request);
  if (keys.cbcV10 && !recentes.has(id)) {
    const guardada = Buffer.from(keys.cbcV10);
    recentes.set(id, guardada);
    yield* Effect.sleep(JANELA).pipe(
      Effect.andThen(
        Effect.sync(() => {
          guardada.fill(0);
          if (recentes.get(id) === guardada) recentes.delete(id);
        }),
      ),
      Effect.forkDetach,
    );
  }
  return keys;
});
