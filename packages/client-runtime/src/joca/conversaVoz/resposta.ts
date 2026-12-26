// JOCA: VOZ-LIVE — a resposta do turno em curso, à medida que chega, para a primeira frase se ler
// logo. O texto de cada mensagem vem do átomo dela, que não refaz a lista inteira a cada pedaço.
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { ThreadStructureVisibleTurnItem } from "../../state/models.ts";

export interface TurnoDaConversa {
  /** The person's message that opened the turn; null before the first one. */
  readonly turno: string | null;
  /** The replies since it, marked finished or not; grows only at the end while the turn runs. */
  readonly respostas: string;
}

export function turnoDaConversa(
  itens: ReadonlyArray<ThreadStructureVisibleTurnItem>,
): TurnoDaConversa {
  let turno: string | null = null;
  let respostas: string[] = [];
  for (const { item } of itens) {
    if (item.type === "user_message" && item.createdBy === "user") {
      turno = item.id;
      respostas = [];
    } else if (item.type === "assistant_message") {
      // The mark says whether the message is finished, which ends its last sentence.
      respostas.push(`${item.streaming ? "+" : "-"}${item.id}`);
    }
  }
  return { turno, respostas: respostas.join(" ") };
}

/** Every assistant message of `respostas` joined, followed as it streams. */
export function atomDasRespostas(
  textoDaMensagem: (ref: ScopedThreadRef, itemId: string) => Atom.Atom<string | null | undefined>,
  ref: ScopedThreadRef | null,
  respostas: string,
): Atom.Atom<string> {
  return Atom.make((get) => {
    if (ref === null || respostas === "") return "";
    return respostas
      .split(" ")
      .map((marcado) => {
        const texto = get(textoDaMensagem(ref, marcado.slice(1))) ?? "";
        return marcado.startsWith("-") ? `${texto}\n` : texto;
      })
      .join("\n");
  });
}
