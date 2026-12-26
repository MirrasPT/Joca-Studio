// B3.12: o pacote do servidor chama-se `t3`, por isso tudo o que o T3 instala ou atualiza («o t3»)
// descarrega o T3 Code original (`pingdotgg/t3code` no GitHub, `t3@` no npm) e trocava o Joca Studio
// por ele. `t3 update`, `t3 service install`/`update`, `t3 up` e o botão de atualizar o servidor recusam
// com esta mensagem (dono, 2026-11-16). Recusar, não apagar: o código do T3 fica intacto.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const JOCA_T3_ORIGINAL_REFUSAL =
  "Joca Studio does not update or install through the original T3 Code. Install a new Joca Studio build instead.";

/** A recusa quando o pedido descarregaria o T3 original; `undefined` se o deixarmos passar. */
function jocaT3OriginalRefusal(): string | undefined {
  return JOCA_T3_ORIGINAL_REFUSAL;
}

/** Falha com o erro do chamador (o T3 mostra-o como já mostra os seus) quando há recusa. */
export function jocaRefuseT3Original<E>(fail: (reason: string) => E): Effect.Effect<void, E> {
  const reason = jocaT3OriginalRefusal();
  return reason === undefined ? Effect.void : Effect.fail(fail(reason));
}

const T3_ORIGINAL_REPOSITORY = /(?:^|[/:])pingdotgg\/t3code(?:\.git)?\/*$/iu;

export const JOCA_T3_ORIGINAL_WRITE_REFUSAL =
  "Joca Studio does not send anything to the original T3 Code repository (pingdotgg/t3code), nor open pull requests or issues there. Use your own copy.";

/** Whether an address, or an `owner/name`, is the original T3 Code repository, on any host alias. */
export const jocaIsT3Original = (address: string): boolean =>
  T3_ORIGINAL_REPOSITORY.test(address.trim().replace(/[?#].*$/u, ""));

export class JocaT3OriginalRefusedError extends Schema.TaggedError<JocaT3OriginalRefusedError>()(
  "JocaT3OriginalRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

/**
 * `true` enquanto o servidor não vai buscar a lista de modelos à internet (`ModelManifest.ts`, de hora
 * a hora): fica a que vem no build. Para voltar a ler (do nosso repositório), devolve `false`.
 */
export function jocaT3ModelManifestOff(): boolean {
  return true;
}
