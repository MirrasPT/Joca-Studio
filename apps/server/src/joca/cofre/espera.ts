// Joca Studio — a casa do cofre está desligada: o chat que precisa dela fica à espera e continua sozinho quando
// ela volta. A espera é o próprio aviso aberto (`vaultWait`), por isso sobrevive a reiniciar a app, vê-se no
// sino e no chat, e «Parar de esperar» é fechá-lo. Nunca se guarda o que ia ser preenchido: o agente
// recebe uma mensagem, lê a página outra vez e pede de novo. Um pagamento não passa por aqui.
import { CommandId, type JocaNotice, MessageId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import type * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import type { JocaCofre } from "./tipos.ts";

const avisoDe = (threadId: ThreadId) => `cofre-espera:${threadId}`;

const textoParaOAgente = (nome: string) =>
  `The user's vault is on "${nome.slice(0, 60)}", which is off or out of reach. Nothing was filled. This chat now waits for it: the app tells the user, and you get a message here when it is back. Finish what does not need the vault, then end your turn. Do not retry, poll or ask for the password.`;

const VOLTOU =
  "[Joca Studio] A máquina do cofre já responde. Continua o que ficou à espera dela. A página pode ter mudado: lê-a outra vez antes de preencher e não uses referências antigas. Se for para pagar, pede o pagamento de novo: precisa de um «sim» novo do dono.";
const SOLTOU = (nome: string) =>
  `[Joca Studio] «${nome}», onde está o cofre, já não está ligada a esta máquina, por isso este chat deixou de esperar por ela. Diz isto ao dono e não tentes outra vez.`;

export const fazerEspera = (
  cofre: Pick<JocaCofre["Service"], "casa">,
  avisos: Pick<JocaAvisos.JocaAvisos["Service"], "todos" | "obter" | "criar" | "atualizar">,
  threads: Pick<
    ThreadManagementService.ThreadManagementServiceShape,
    "getThreadShell" | "sendToThread"
  >,
  parado: Effect.Effect<boolean>,
) => {
  const fechar = (id: string, status: JocaNotice["status"]) =>
    avisos.atualizar(id, (aviso) => (aviso.status === "open" ? { ...aviso, status } : aviso));

  const esperar = Effect.fn("JocaCofre.esperarPelaCasa")(
    function* (threadId: ThreadId) {
      const casa = yield* cofre.casa;
      if (casa.estado !== "desligada") return null;
      yield* avisos.criar({
        kind: "needsYou",
        title: `À espera de «${casa.nome.slice(0, 80)}»`,
        body: `O cofre está em «${casa.nome}», que está desligada ou sem rede. Liga-a e abre lá o Joca Studio: este chat continua sozinho.`,
        urgent: false,
        source: { type: "system" },
        target: { environmentId: null, threadId },
        action: { type: "vaultWait", threadId, machine: casa.nome },
        chave: avisoDe(threadId),
      });
      return textoParaOAgente(casa.nome);
    },
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not leave a chat waiting for the vault", {
        detail: error.detail,
      }).pipe(Effect.as(null)),
    ),
  );

  const acabar = Effect.fn("JocaCofre.acabarEsperaPelaCasa")(
    function* (threadId: ThreadId) {
      const id = avisoDe(threadId);
      if ((yield* avisos.todos).some((aviso) => aviso.id === id && aviso.status === "open")) {
        yield* fechar(id, "seen");
      }
    },
    Effect.catch((error) =>
      Effect.logWarning("JOCA could not end a chat's wait for the vault", {
        detail: error.detail,
      }),
    ),
  );

  /** The message's id comes from the wait: cut between sending and closing, it is not sent twice. */
  const continuar = Effect.fn("JocaCofre.continuarDepoisDaCasa")(
    function* (aviso: JocaNotice, threadId: ThreadId, texto: string | null) {
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null || shell.archivedAt !== null || shell.deletedAt !== null)
        return yield* fechar(aviso.id, "expired");
      // «Parar» in the chat, after it began to wait.
      if (shell.latestRunStopRequested === true) return yield* fechar(aviso.id, "declined");
      if (texto === null || (yield* avisos.obter(aviso.id)).status !== "open") return;
      const id = `joca-cofre-espera:${threadId}:${aviso.createdAt}`;
      yield* threads.sendToThread({
        projectId: shell.projectId,
        commandId: CommandId.make(id),
        threadId,
        messageId: MessageId.make(id),
        text: texto,
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      });
      yield* fechar(aviso.id, "seen");
    },
    (effect, _aviso, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not resume a chat that waited for the vault", {
            threadId,
            cause,
          }),
        ),
      ),
  );

  const varrer = Effect.gen(function* () {
    const aEspera = (yield* avisos.todos).flatMap((aviso) =>
      aviso.status === "open" && aviso.action?.type === "vaultWait"
        ? [{ aviso, threadId: aviso.action.threadId }]
        : [],
    );
    if (aEspera.length === 0 || (yield* parado)) return;
    const casa = yield* cofre.casa;
    const texto =
      casa.estado === "pronta" ? VOLTOU : casa.estado === "solta" ? SOLTOU(casa.nome) : null;
    for (const { aviso, threadId } of aEspera) yield* continuar(aviso, threadId, texto);
  }).pipe(Effect.withSpan("JocaCofre.varrerEsperas"));

  return { esperar, acabar, varrer };
};
