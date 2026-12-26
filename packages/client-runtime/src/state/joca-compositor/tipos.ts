import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  OrchestrationMessageContext,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";

export interface JocaComposerActionProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Names the draft on screen; a new chat has one before the server knows the thread. */
  readonly draftKey: string;
  /** The editor holds the answer to a question, which is not this draft. */
  readonly answering?: boolean;
  readonly disabled: boolean;
  /** What a message sent now would use; mobile does not say. */
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
  /** The text cannot change now, whatever the connection; `disabled` also covers being offline. */
  readonly editorLocked?: boolean;
  readonly readPrompt: () => string;
  readonly replacePrompt: (prompt: string) => void;
}

export interface JocaSend {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
  readonly prompt: string;
}

export type JocaRequestMark = NonNullable<OrchestrationMessageContext["jocaRequest"]>;
export interface JocaPrepared {
  readonly prompt: string;
  /** Goes on the message's context: the server prepares it before the agent starts. */
  readonly request?: JocaRequestMark | undefined;
}
/**
 * What to send, or `null` to keep the draft and send nothing. Never waits: a message leaves as it
 * was when the person sent it, and slow work goes in `request`, for the server to finish.
 */
export type JocaPrepareSend = (send: JocaSend) => JocaPrepared | null;

export interface JocaMessageExtrasProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly text?: string;
  readonly request?: JocaRequestMark | undefined;
  readonly role: "user" | "assistant";
}
