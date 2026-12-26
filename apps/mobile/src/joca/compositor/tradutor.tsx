import {
  type JocaComposerActionProps,
  clearTranslation,
  followTranslation,
  translationDraft,
  watchTranslator,
} from "@t3tools/client-runtime/state/joca-compositor";
import type { JocaPreparedRequest } from "@t3tools/contracts";
import { getLocale, useGT } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pressable } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useComposerDraft } from "../../state/use-composer-drafts";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import { translator, useTranslationOptions } from "../tradutor/rpc";
import { Details } from "../tradutor/Details";
import type { JocaComposerPiece } from "./tipos";

const notify = (title: string) => Dialog.alert(title);

function Action(props: JocaComposerActionProps) {
  return props.answering ? null : <Translate key={props.draftKey} {...props} />;
}
function Translate(props: JocaComposerActionProps) {
  const { environmentId, threadId, draftKey } = props;
  const gt = useGT();
  const person = usePersonSettings();
  const { options, canTranslate } = useTranslationOptions(environmentId, threadId);
  const text = useComposerDraft(props.draftKey).text;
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
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Cancel translation`}
        className="min-h-11 flex-row items-center gap-2 px-2 active:opacity-70"
        onPress={cancel}
      >
        <AppText textRole="footnote" className="text-foreground-muted" accessibilityRole="alert">
          {gt`Translating request…`}
        </AppText>
        <AppText textRole="footnote" className="text-foreground">
          {gt`Cancel`}
        </AppText>
      </Pressable>
    );
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        className="size-11 items-center justify-center active:opacity-70"
        disabled={props.disabled}
        onPress={() => void run()}
      >
        <SymbolView
          name={draft ? "textformat.size" : "textformat"}
          size={18}
          type="monochrome"
          tintColorClassName="accent-foreground"
        />
      </Pressable>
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
