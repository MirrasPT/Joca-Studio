// «Travar tudo», do ícone junto ao relógio: interrompe o trabalho a correr em todas as máquinas ligadas.
// Suspender de forma persistente (assistentes, bots e rotinas) é da frente Permissões, que o liga aqui.
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { fiosATrabalhar } from "@t3tools/client-runtime/state/joca-notificacoes";
import { getMessages, msg } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShells } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";

const outros = new Set<() => void>();

/** Para o que não é um chat e também tem de parar: live, gravação, controlo. */
export function aoTravarTudo(parar: () => void): () => void {
  outros.add(parar);
  return () => outros.delete(parar);
}

export async function travarTudo(): Promise<void> {
  for (const parar of outros) parar();
  const fios = fiosATrabalhar(readThreadShells());
  const resultados = await Promise.all(
    fios.map((fio) =>
      runAtomCommand(
        appAtomRegistry,
        threadEnvironment.interruptTurn,
        { environmentId: fio.environmentId, input: { threadId: fio.id } },
        { reportFailure: false },
      ),
    ),
  );
  const m = await getMessages();
  const porParar = fios.filter((_, i) => resultados[i]?._tag !== "Success");
  if (porParar.length > 0) {
    toastManager.add({
      type: "error",
      title: m(msg("Some work couldn't be stopped")),
      description: porParar.map((fio) => fio.title).join(", "),
    });
    return;
  }
  toastManager.add({
    type: "success",
    title: fios.length === 0 ? m(msg("Nothing was running")) : m(msg("All work was stopped")),
  });
}
