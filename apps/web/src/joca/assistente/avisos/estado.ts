// Joca Studio — ROT: que aba do diálogo dos avisos e rotinas do JOCA está aberta nesta janela.
// REG: e a aba da atividade (o que o JOCA fez, está a fazer e vai fazer).
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../../rpc/atomRegistry";

// ROT-TAREFAS: as rotinas passaram para Definições → Tarefas agendadas.
export type AbaDosAvisos = "avisos" | "atividade";

export const dialogoAvisosAbertoAtom = Atom.make<AbaDosAvisos | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("joca:notices-dialog"),
);

export function abrirDialogoAvisos(aba: AbaDosAvisos = "avisos"): void {
  appAtomRegistry.set(dialogoAvisosAbertoAtom, aba);
}
