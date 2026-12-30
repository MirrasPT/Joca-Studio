import { useAtomValue } from "@effect/atom-react";
import {
  type JocaMessageExtrasProps,
  termOfDraft,
  withTerm,
} from "@t3tools/client-runtime/state/joca-compositor";
import { JOCA_TERMS_MAX, type JocaTranslationPoint } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogHeader,
  DialogPanel,
  DialogFooter,
} from "../../components/ui/dialog";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import { translator } from "./rpc";

interface Props {
  original: string;
  points: ReadonlyArray<JocaTranslationPoint>;
  suggestion?: string | undefined;
  question?: string | undefined;
  /** The version the person changed by hand, which the agent follows. */
  technical?: string | undefined;
  message?: JocaMessageExtrasProps;
  close: () => void;
  undo?: () => void;
}
export function Details(props: Props) {
  return props.message ? <Sent {...props} message={props.message} /> : <Table {...props} />;
}
function Sent(props: Props & { message: JocaMessageExtrasProps }) {
  const allowed = useAtomValue(translator.correct.permissionAtom(props.message.environmentId));
  return <Table {...props} allowed={allowed} />;
}
function Table({
  original,
  points,
  suggestion,
  question,
  technical,
  close,
  undo,
  message,
  allowed,
}: Props & { allowed?: boolean }) {
  const gt = useGT();
  const [selected, select] = useState<number | null>(null);
  const [correction, change] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { jocaTranslatorTerms: terms } = usePersonSettings();
  const point = selected === null ? undefined : points[selected];
  const asTerm = point && termOfDraft({ meaning: "", ...point });
  const withPoint = asTerm && withTerm(terms, asTerm);
  const keepTerm = async () => {
    if (!withPoint || busy) return;
    setBusy(true);
    setFailed(false);
    const kept = await personSync.change({ jocaTranslatorTerms: withPoint }).then(
      () => true,
      () => false,
    );
    setBusy(false);
    if (kept) close();
    else setFailed(true);
  };
  const submit = async () => {
    if (!message || selected === null || !correction.trim() || busy) return;
    setBusy(true);
    setFailed(false);
    const sent = await translator
      .correctPoint(message.environmentId, {
        threadId: message.threadId,
        messageId: message.messageId,
        index: selected,
        correction: correction.trim(),
      })
      .then(
        () => true,
        () => false,
      );
    setBusy(false);
    if (sent) close();
    else setFailed(true);
  };
  const labels = [gt`What I said`, gt`In technical terms`, gt`What it means`];
  const title = gt`Request translator`;
  const choose = (index: number) => {
    select(index);
    change("");
    setFailed(false);
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <p dir="auto" className="whitespace-pre-wrap wrap-anywhere text-sm">
            {original}
          </p>
          {technical && (
            <div className="text-sm">
              <strong>{gt`Version the agent follows, changed by you`}</strong>
              <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
                {technical}
              </p>
            </div>
          )}
          {allowed && (
            <p className="text-xs text-muted-foreground">{gt`Choose a point to correct it.`}</p>
          )}
          <div className="text-sm">
            <div className="hidden grid-cols-3 gap-3 text-xs text-muted-foreground sm:grid">
              {labels.map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
            {points.map((point, index) => (
              <button
                type="button"
                key={point.said + point.term}
                disabled={!allowed || busy}
                aria-pressed={selected === index}
                className="grid w-full gap-2 rounded-md py-3 text-start enabled:cursor-pointer enabled:hover:bg-muted aria-pressed:bg-muted sm:grid-cols-3 sm:gap-3"
                onClick={() => choose(index)}
              >
                {[point.said, point.technical, point.meaning].map((value, column) =>
                  value ? (
                    <span key={labels[column]} className="min-w-0 wrap-anywhere">
                      <span className="block text-xs text-muted-foreground sm:hidden">
                        {labels[column]}
                      </span>
                      <bdi data-joca-sem-traducao>{value}</bdi>
                    </span>
                  ) : null,
                )}
              </button>
            ))}
          </div>
          {question && (
            <p dir="auto" className="wrap-anywhere text-sm">
              {question}
            </p>
          )}
          {suggestion && (
            <div className="text-sm">
              <strong>{gt`Suggestion only`}</strong>
              <p dir="auto" className="wrap-anywhere">
                {suggestion}
              </p>
            </div>
          )}
          {selected !== null && (
            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <Input
                autoFocus
                maxLength={1000}
                aria-label={gt`What I meant`}
                placeholder={gt`What I meant`}
                value={correction}
                onChange={(event) => change(event.target.value)}
                disabled={busy}
              />
              {failed && <span role="alert">{gt`Couldn’t save it. Try again.`}</span>}
              <Button
                type="submit"
                disabled={busy || !correction.trim()}
              >{gt`Send correction`}</Button>
              {withPoint && withPoint.length <= JOCA_TERMS_MAX && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void keepTerm()}
                >{gt`Save to my terms`}</Button>
              )}
            </form>
          )}
        </DialogPanel>
        <DialogFooter>
          {undo && <Button type="button" variant="outline" onClick={undo}>{gt`Undo`}</Button>}
          <Button type="button" disabled={busy} onClick={close}>{gt`Close`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
