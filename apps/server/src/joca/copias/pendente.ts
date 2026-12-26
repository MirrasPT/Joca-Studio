// oxlint-disable effecttsgo/node-builtin-import -- Two file checks, also made before the server's runtime exists.
// Joca Studio — uma reposição feita e por aplicar: entre repor e reiniciar, a base e os ficheiros em uso vão
// ser trocados e o que se escrever neles perde-se. Lê-se do disco de cada vez, por isso acaba sozinho quando
// a reposição entra, falha ou se desfaz. O orquestrador importa este ficheiro: nada daqui o pode importar de volta.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { OrchestrationV2ServerCommand } from "@t3tools/contracts";

import type { Lingua } from "../gasto/frases.ts";

/**
 * Everything a restore puts in at the next start, under `<stateDir>/joca-copias`. It is prepared in
 * `A_PREPARAR` and gets this name in one rename, with the mark already inside: whole, or not there.
 */
export const A_REPOR = "a-repor";
export const A_PREPARAR = "a-preparar";
/** On its way out: nothing reads it. */
export const A_LARGAR = "a-largar";
export const PRONTA = "pronta.json";
export const ANTES_DA_REPOSICAO = "antes-da-reposicao";
/** What «Parar tudo» keeps for the resume. It belongs to the conversations in use. */
export const GUARDADOS = "ao-retomar.json";

/** `pasta` is `<stateDir>/joca-copias`. */
export const reposicaoPorAplicar = (pasta: string): boolean =>
  NodeFS.existsSync(NodePath.join(pasta, A_REPOR, PRONTA));

export const pastaDasCopias = (stateDir: string) => NodePath.join(stateDir, "joca-copias");

// Restores this run put in. Another program may hold the mark: the app owes no restart for that.
const jaEntraram = new Set<string>();
export const reposicaoEntrou = (pasta: string) => void jaEntraram.add(pasta);
export const reposicaoPorEntrar = (pasta: string) => void jaEntraram.delete(pasta);

export const faltaReiniciar = (stateDir: string): boolean => {
  const pasta = pastaDasCopias(stateDir);
  return !jaEntraram.has(pasta) && reposicaoPorAplicar(pasta);
};

export const recusaAteReiniciar = (lingua: Lingua) =>
  lingua === "pt"
    ? "Foi reposta uma cópia de segurança e falta reiniciar a app nesse computador. Até lá não se aceita nada de novo, porque se perdia. Reinicia-a e tenta outra vez."
    : "A backup was restored and the app on that computer still has to restart. Nothing new is accepted until then, because it would be lost. Restart it and try again.";

/** What still goes in: stopping work, and letting a turn that was already running reach its end. */
const ACABA_O_QUE_CORRE: ReadonlySet<OrchestrationV2ServerCommand["type"]> = new Set([
  "thread.stop",
  "run.interrupt",
  "subagent.stop",
  "queued-run.cancel",
  "runtime-request.respond",
  "runtime-request.delivery.fail",
  "thread.user-input.dismiss",
  "thread.interrupt.unresponsive",
  "thread.guest-share.close",
  "provider-session.detach",
  "run.output.submit",
  "checkpoint.rollback.fail",
  "prepared-run.progress",
  "prepared-run.fail",
  "notification.delivery.accept",
  "delegated_task.completion-delivery.acknowledge",
  "delegated_task.completion-delivery.dispose",
  "delegated_task.remote.complete",
  "delegated_task.remote.stop",
  "thread.created.record",
  "thread.title.regeneration.complete",
  "thread.pull-request.sync",
  "thread.pull-request-link.sync",
  "thread.auto-settle",
  "thread.visit",
]);

export const comandoPerdiaSe = (type: OrchestrationV2ServerCommand["type"]) =>
  !ACABA_O_QUE_CORRE.has(type);
