// JOCA: ROT — camada a das rotinas: as verificações fixas, sem modelo e sem scripts do utilizador.
import type {
  JocaNoticePoint,
  JocaRoutineCheck,
  ProjectId,
  ScheduledTaskId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type { HttpClient } from "effect/http";
import type * as Path from "effect/Path";
import type { ChildProcessSpawner } from "effect/process";

import type * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import type { ThreadManagementService } from "../../../../orchestration-v2/ThreadManagementService.ts";
import type { ErroDaVerificacao } from "../regras.ts";
import type { AcaoDaVigia, AvisoNovo, EntradaDaPorta, ItemNovo } from "../tipos.ts";
import { verificarEmail } from "./email.ts";
import { verificarGmail } from "./gmail.ts";
import { verificarPagina } from "./pagina.ts";
import { verificarManha } from "./resumo.ts";
import { verificarTrabalhadores } from "./trabalhadores.ts";
import { verificarWebhook } from "./webhook.ts";
import { verificarTarefas } from "./tarefas.ts";

export interface ContextoDaVerificacao {
  readonly rotina: { readonly id: ScheduledTaskId; readonly nome: string };
  readonly agora: Date;
  readonly fuso: string;
  readonly jocaProjectId: ProjectId;
  readonly manha: EntradaDaPorta["manha"];
}

export interface EmailLido {
  readonly uid: number;
  readonly de: string;
  readonly assunto: string;
  readonly em: string;
  readonly trecho: string;
}

export interface ResultadoDaVerificacao {
  readonly fire: boolean;
  readonly message?: string;
  /** undefined = keep the previous state. */
  readonly state?: unknown;
  readonly avisos?: ReadonlyArray<AvisoNovo>;
  readonly acoes?: ReadonlyArray<AcaoDaVigia>;
  readonly pontos?: ReadonlyArray<JocaNoticePoint>;
  readonly bloqueio?: "missing-credential";
  /** The email check's new emails, for the email preset's per-email decision. */
  readonly emails?: ReadonlyArray<EmailLido>;
  /**
   * JOCA-V2: the new items, one per thing found, for the decision and for JOCA's chat. Without
   * them the chat gets `message` as a single item.
   */
  readonly itens?: ReadonlyArray<ItemNovo>;
}

export const correrVerificacao = (
  check: JocaRoutineCheck,
  estado: unknown,
  ctx: ContextoDaVerificacao,
): Effect.Effect<
  ResultadoDaVerificacao,
  ErroDaVerificacao,
  | HttpClient.HttpClient
  | ServerSecretStore.ServerSecretStore
  | ThreadManagementService
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
> => {
  switch (check.kind) {
    case "always":
      return Effect.succeed<ResultadoDaVerificacao>({ fire: true, message: "" });
    case "page":
      return verificarPagina(check, estado);
    case "email":
      return verificarEmail(check, estado, ctx);
    case "workers":
      return verificarTrabalhadores(check, estado, ctx);
    case "morning":
      return verificarManha(ctx);
    // JOCA-V2: Onda 3B.
    case "gmail":
      return verificarGmail(check, estado);
    // JOCA: TAREFAS
    case "tasks":
      return verificarTarefas(check, estado);
    case "webhook":
      return verificarWebhook(check, estado);
  }
};
