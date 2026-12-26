import {
  type JocaComposerActionProps,
  clearTranslation,
  followTranslation,
  translationDraft,
  watchTranslator,
} from "@t3tools/client-runtime/state/joca-compositor";
import type { JocaPreparedRequest } from "@t3tools/contracts";
import { getLocale, useGT } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { LanguagesIcon, BookOpenIcon } from "lucide-react";
import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { useComposerDraftStore } from "../../composerDraftStore";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import { translator, useTranslationOptions } from "../tradutor/rpc";
import { Details } from "../tradutor/Details";
import type { JocaComposerPiece } from "./tipos";

const notify = (title: string) => toastManager.add({ type: "info", title });

function Action(props: JocaComposerActionProps) {
  return props.answering ? null : <Translate key={props.draftKey} {...props} />;
}
function Translate(props: JocaComposerActionProps) {
  const { environmentId, threadId, draftKey } = props;
  const gt = useGT();
  const person = usePersonSettings();
  const { options, canTranslate } = useTranslationOptions(environmentId, threadId);
  const text = useComposerDraftStore(
    (state) => state.draftsByThreadKey[props.draftKey]?.prompt ?? "",
  );
  const draft = useSyncExternalStore(watchTranslator, () => translationDraft(props));
  const [running, setRunning] = useState<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prevent a late server response from replacing another chat's editor
  useEffect(() => () => running?.abort(), [running]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the draft store also clears on a successful send or discard
  useEffect(() => followTranslation({ draftKey }, text), [draftKey, text]);
  const mode = options?.chat ?? options?.assistant ?? person.jocaTranslatorMode;
  // A translated draft can always go back to the person's words, even without its server.
  if (!text.trim() || (!draft && (!canTranslate || mode === "off"))) return null;
  const cancel =
    running &&
    (() => {
      running.abort();
      setRunning(null);
    });
  const title = draft ? gt`Review translation` : gt`Professionalize`;
  const review = (result: JocaPreparedRequest) => {
    translator.seen(environmentId, result.points ?? []);
    setOpen(true);
  };
  const run = async () => {
    if (draft) return review(draft);
    const prompt = props.readPrompt();
    if (!prompt.trim()) return;
    const controller = new AbortController();
    setRunning(controller);
    const result = await translator
      .preview({ environmentId, threadId, draftKey, prompt }, getLocale(), controller.signal)
      .catch(() => null);
    if (controller.signal.aborted) return;
    setRunning(null);
    if (props.readPrompt() !== prompt) {
      notify(gt`The text changed while translating, so it was left as it is.`);
      return;
    }
    if (!result || result.problem) {
      notify(
        result?.problem === "model"
          ? gt`The chosen translation model isn’t available on this machine. Your words are unchanged.`
          : gt`Couldn’t translate. Your words are unchanged.`,
      );
      return;
    }
    if (!result.technical) {
      notify(gt`Your request is already clear.`);
      return;
    }
    props.replacePrompt(result.technical);
    translator.remember({ environmentId, threadId, draftKey, prompt }, result);
    review(result);
  };
  if (cancel)
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground" role="status">
        {gt`Translating request…`}
        <Button variant="ghost" size="xs" type="button" onClick={cancel}>
          {gt`Cancel`}
        </Button>
      </span>
    );
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        title={title}
        aria-label={title}
        disabled={draft ? props.editorLocked : props.disabled}
        onClick={() => void run()}
      >
        {draft ? <BookOpenIcon /> : <LanguagesIcon />}
      </Button>
      {open && draft?.points && (
        <Details
          original={draft.original}
          points={draft.points}
          suggestion={draft.suggestion}
          question={draft.question}
          close={() => setOpen(false)}
          undo={() => {
            props.replacePrompt(draft.original);
            clearTranslation(props);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

export const piece: JocaComposerPiece = {
  Action,
  prepareSend: (send) =>
    translator.send(send, getLocale(), personSync.settings().jocaTranslatorMode),
};
