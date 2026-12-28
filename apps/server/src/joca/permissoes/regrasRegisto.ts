/**
 * JOCA's rules, as the permissions reach them: the rules are built on top of the permissions, so
 * they register here, as `regraRegisto.ts` does.
 */
import type { JocaActionKind, JocaChatAlways, JocaChatFamily, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { PedidoAoTravao, VereditoDoTravao } from "../assistente/reg/tipos.ts";
import type { Ordem } from "./ordens.ts";

/** «sim»: the owner's yes to this very call, spent now. A card: where it still waits for one. */
export type SimDoOutroLado = "sim" | { readonly noticeId: string } | null;

export interface AcaoSemDono {
  /** Null when it only reaches something. */
  readonly tipo: JocaActionKind | null;
  /** What it does in a few words, in the person's language, to follow «asks to». */
  readonly oQueFaz: string;
  readonly descricao: string;
  readonly versoes: ReadonlyArray<string>;
  /** The key the GitHub rule gives the same call in a normal chat. */
  readonly tambem: string | null;
  /** What «always in this chat» would cover of it. */
  readonly noChat: JocaChatAlways;
  /** Asked about in YOLO mode too: it may be a payment. */
  readonly pedeEmYolo: boolean;
}

export interface RegrasDoOutroLado {
  /** `desde`: what was said before the person last stopped the assistants counts for nothing. */
  readonly gastarSim: (
    chaves: ReadonlyArray<string>,
    desde: number,
  ) => Effect.Effect<SimDoOutroLado>;
  /** Asks the owner about one call of a chat whose assistant is not known. */
  readonly pedirSemDono: (
    pedido: PedidoAoTravao,
    acao: AcaoSemDono,
  ) => Effect.Effect<VereditoDoTravao>;
  /** Asks the owner, once, whether an order that someone else wrote to a chat in YOLO mode counts. */
  readonly pedirOrdem: (
    pedido: Pick<PedidoAoTravao, "threadId" | "superficie" | "ferramenta">,
    ordem: Ordem,
  ) => Effect.Effect<VereditoDoTravao>;
  /** Answers the open requests of a chat that what the owner now allowed in it covers. */
  readonly libertar: (
    threadId: ThreadId,
    familias: ReadonlyArray<JocaChatFamily>,
  ) => Effect.Effect<void>;
  /** Answers the open requests of the chats in YOLO mode, except those that may be payments. */
  readonly libertarEmYolo: Effect.Effect<void>;
}

/** What YOLO mode answers to what the app itself asks this chat's person: «pergunta» leaves it to them. */
export type PassaPergunta = (
  threadId: ThreadId,
  pergunta: string,
) => Effect.Effect<"sim" | "nao" | "pergunta">;

let passaPergunta: PassaPergunta | undefined;

export const definirPassaPergunta = (nova: PassaPergunta): (() => void) => {
  passaPergunta = nova;
  return () => {
    if (passaPergunta === nova) passaPergunta = undefined;
  };
};

export const perguntaPassaEmYolo: PassaPergunta = (threadId, pergunta) =>
  passaPergunta?.(threadId, pergunta) ?? Effect.succeed("pergunta");

let regras: RegrasDoOutroLado | undefined;

export const definirRegrasDoOutroLado = (novas: RegrasDoOutroLado): (() => void) => {
  regras = novas;
  return () => {
    if (regras === novas) regras = undefined;
  };
};

export const regrasDoOutroLado = (): RegrasDoOutroLado | undefined => regras;
