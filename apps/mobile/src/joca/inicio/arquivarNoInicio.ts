// Joca Studio — MOVEL-JOCA: arquivar no Início pelo toque longo no cabeçalho da pasta. Só o botão do diálogo
// de confirmação arquiva (o caminho das Definições, `useArquivoProjeto`): um toque acidental não perde nada.
import { msg, mSource } from "gt-react-native";

import type { ConfirmDialogRequest } from "../../components/ui/Dialog.types";
import type { MessageResolver } from "../../i18n/messages";
import type { JocaPastaListItem } from "./pastas";

export type AcaoDoToqueLongo = "arquivar" | "desarquivar";

/** «Sem projeto» não se arquiva; uma pasta arquivada só aparece com chats a correr e oferece desarquivar. */
export function acaoDoToqueLongo(
  item: Pick<JocaPastaListItem, "loose" | "archived" | "projects">,
): AcaoDoToqueLongo | null {
  if (item.loose || item.projects.length === 0) return null;
  return item.archived ? "desarquivar" : "arquivar";
}

export function confirmarEArquivar(
  input: {
    readonly titulo: string;
    readonly acao: AcaoDoToqueLongo;
    readonly confirmar: (pedido: ConfirmDialogRequest) => void;
    readonly executar: () => Promise<boolean>;
  },
  m: MessageResolver = mSource,
): void {
  const executar = () =>
    void input.executar().catch((erro: unknown) => console.warn("[joca-arquivar] failed", erro));
  input.confirmar(
    input.acao === "arquivar"
      ? {
          title: m(msg`Archive ${{ project: input.titulo }}?`),
          message: m(msg`The project and its chats go to the Archive. Nothing is deleted.`),
          confirmText: m(msg({ context: "verb, confirms archiving a project" })`Archive`),
          destructive: true,
          onConfirm: executar,
        }
      : {
          title: m(msg`Unarchive project`),
          message: m(
            msg`Restore ${{ project: input.titulo }} to your projects? Its archived chats stay in the archive.`,
          ),
          confirmText: m(msg`Unarchive`),
          onConfirm: executar,
        },
  );
}
