// Joca Studio — JOCA-OLHO: a linha «Escreve ou fala…» do JOCA aberto. Envia para o chat do JOCA com o mesmo
// comando do chat lateral (`threadEnvironment.startTurn`), por isso serve qualquer fornecedor. O ditado é o do
// T3 (`useTextFieldSpeech` → `VoiceInputSession`), que já pausa o som e silencia o sistema enquanto grava.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import type { ReactNode, RefObject } from "react";

import { newMessageId } from "../../../lib/utils";
import { formatEnvironmentQueryError } from "../../../state/query";
import { threadEnvironment } from "../../../state/threads";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { type TextFieldSpeech, useTextFieldSpeech } from "../../../speech/useTextFieldSpeech";

const OWNER_KEY = "joca-flutuante";

/** O ditado da janela do JOCA; só existe com um ambiente onde ditar. */
export function DitadoDoJoca(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly texto: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onTexto: (texto: string) => void;
  readonly desativado: boolean;
  readonly children: (speech: TextFieldSpeech) => ReactNode;
}) {
  const speech = useTextFieldSpeech({
    environmentId: props.environmentId,
    projectId: props.projectId,
    ownerKey: OWNER_KEY,
    text: props.texto,
    textareaRef: props.textareaRef,
    onTextChange: props.onTexto,
    disabled: props.desativado,
  });
  return props.children(speech);
}

/** Envia ao chat do JOCA; devolve o id da mensagem enviada ou a razão da falha (Lei 1). */
export function useEnviarAoJoca(
  chat: ScopedThreadRef | null,
  shell: Pick<EnvironmentThreadShell, "runtimeMode"> | null,
) {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const m = useMessages();
  return async (
    text: string,
  ): Promise<
    | { readonly _tag: "Enviado"; readonly messageId: string }
    | { readonly _tag: "Falhou"; readonly razao: string | null }
  > => {
    if (chat === null || shell === null) return { _tag: "Falhou", razao: null };
    const messageId = newMessageId();
    const resultado = await startTurn({
      environmentId: chat.environmentId,
      input: {
        threadId: chat.threadId,
        message: { messageId, role: "user", text, attachments: [] },
        runtimeMode: shell.runtimeMode,
        interactionMode: "default",
        createdAt: new Date().toISOString(),
      },
    });
    if (resultado._tag === "Success") return { _tag: "Enviado", messageId };
    return {
      _tag: "Falhou",
      razao: isAtomCommandInterrupted(resultado)
        ? null
        : formatEnvironmentQueryError(resultado.cause, m),
    };
  };
}

export function LinhaDeEntrada(props: {
  readonly texto: string;
  readonly onTexto: (texto: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly desativada: boolean;
  /** O rótulo da tecla global; `null` sem tecla registada (a `.tecla` esconde-se). */
  readonly tecla: string | null;
  readonly onEnviar: () => void;
  readonly onFalar: () => void;
}) {
  const gt = useGT();
  const { textareaRef } = props;
  return (
    <div data-entrada="" data-joca-regiao="">
      <textarea
        ref={textareaRef}
        rows={1}
        value={props.texto}
        disabled={props.desativada}
        placeholder={gt`Write or speak…`}
        aria-label={gt`Write or speak…`}
        onChange={(event) => props.onTexto(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          props.onEnviar();
        }}
      />
      {props.tecla === null ? null : (
        <button
          type="button"
          data-tecla=""
          aria-label={gt`Talk to the assistant`}
          disabled={props.desativada}
          onClick={props.onFalar}
        >
          {props.tecla}
        </button>
      )}
    </div>
  );
}
