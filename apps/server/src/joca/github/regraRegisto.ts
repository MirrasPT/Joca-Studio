/**
 * The GitHub rule, registered in a module so JOCA's rules and the pull request tools read it
 * without one more service in their layers, as `travaoRegisto.ts` does.
 */
import type { JocaGithubError, ProjectId, ThreadId } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

import type { AcaoParaODono, PasseDeEnvio, PedidoAoTravao } from "../assistente/reg/tipos.ts";
import type { GitAction } from "./terminal.ts";

export interface AcaoNumBranch {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly folder: string;
  readonly tool: string;
  /** What the owner approves: the same call with the same values, once. */
  readonly args: Readonly<Record<string, unknown>>;
  /** The branch that changes. Left out it is the folder's own; `null`, one that cannot be told, asks. */
  readonly branch?: string | null | undefined;
  readonly what: string;
}

/** What Git tells the hook of a push, just before it leaves. */
export interface Envio {
  readonly threadId: ThreadId;
  readonly pasta: string;
  /** The folder the command ran in, inside `pasta`. */
  readonly onde: string;
  /** Where the repository is, when it is not the one of `pasta`; "" when it is. */
  readonly dir: string;
  readonly remoto: string;
  readonly url: string;
  /** The command Git connects with, when it is not its own `ssh`; "" when it is. */
  readonly ssh: string;
  /** A hook of the agent's started it, not one of its commands. */
  readonly gancho: boolean;
  readonly refs: ReadonlyArray<{
    /** The commit it sends; zeros when it deletes. */
    readonly versao: string;
    readonly para: string;
    /** The commit that is there now; zeros when there is none. */
    readonly antes: string;
  }>;
}
/** The push a pull request makes before it opens. */
export interface EnvioDoPullRequest {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly folder: string;
  /** Left out, the folder's own branch. */
  readonly head: string | undefined;
  readonly base: string | null;
  readonly title: string;
  readonly private: boolean;
}
export interface EnvioAutorizado {
  readonly pino: PinoDoEnvio;
  /** Where the pull request opens, `host/owner/name`; null where the host does not say beforehand. */
  readonly repositorio: string | null;
  /** To run once the push may have happened: records what this app sent. */
  readonly enviado: Effect.Effect<void>;
}
/** What was checked, and so the only thing that may be sent: see `PinnedPush` in `GitVcsDriver.ts`. */
export interface PinoDoEnvio {
  readonly commit: string;
  readonly ref: string;
  readonly urls: ReadonlyArray<string> | null;
}

export interface RegraDoGithub {
  /** The part of these actions that needs the owner, or null. */
  readonly avaliar: (
    pedido: PedidoAoTravao,
    acoes: ReadonlyArray<GitAction>,
  ) => Effect.Effect<AcaoParaODono | null, JocaGithubError>;
  /** Why this action may not go ahead now, or null when it may. */
  readonly recusa: (acao: AcaoNumBranch) => Effect.Effect<string | null>;
  /** A command the person let through: the pushes they saw in it pass Git's hook too. */
  readonly deixarPassar: (
    pedido: Pick<PedidoAoTravao, "threadId" | "chamada">,
    passes: ReadonlyArray<PasseDeEnvio> | undefined,
  ) => Effect.Effect<void>;
  /** A command of this chat runs from now until `comandoAcabou`. */
  readonly comandoComecou: (threadId: ThreadId, chamada: string) => Effect.Effect<void>;
  /**
   * What that command did not use is gone. `continua`: it goes on in the background. No
   * `chamada`: some command of a provider that does not name them. No chat: one that went on there.
   */
  readonly comandoAcabou: (
    threadId: ThreadId | null,
    chamada: string | undefined,
    continua: boolean,
  ) => Effect.Effect<void>;
  /** Everything was stopped: what those it stops were let through is gone. */
  readonly esquecerPassesParados: Effect.Effect<void>;
  /** Why this push may not leave now, or null when it may. */
  readonly avaliarEnvio: (envio: Envio) => Effect.Effect<string | null>;
}

export interface RegraDosEnvios {
  readonly autorizarPullRequest: (
    envio: EnvioDoPullRequest,
  ) => Effect.Effect<EnvioAutorizado | { readonly recusa: string }>;
}

let envios: RegraDosEnvios | undefined;

export const definirRegraDosEnvios = (nova: RegraDosEnvios | undefined): void => {
  envios = nova;
};

export const regraDosEnvios = (): RegraDosEnvios | undefined => envios;

let regra: RegraDoGithub | undefined;

export const definirRegraDoGithub = (nova: RegraDoGithub | undefined): void => {
  regra = nova;
};

export const regraDoGithub = (): RegraDoGithub | undefined => regra;
