import { useAtomValue } from "@effect/atom-react";
import type { JocaMessageExtrasProps } from "@t3tools/client-runtime/state/joca-compositor";
import { readJocaRequest } from "@t3tools/shared/jocaTradutor";
import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { Details } from "../tradutor/Details";
import { translator } from "../tradutor/rpc";
import type { JocaMessagePiece } from "./tipos";

/** The message is in the chat already; the agent starts when this ends. */
export function RequestState({ request, ...props }: JocaMessageExtrasProps) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const allowed = useAtomValue(translator.sendAsIsPermission(props.environmentId));
  if (!request) return null;
  if (request.state === "failed")
    return (
      <p className="text-end text-xs text-muted-foreground">
        {request.problem === "model"
          ? gt`The chosen translation model isn’t available on this machine. The agent got your original request.`
          : gt`Couldn’t translate. The agent got your original request.`}
      </p>
    );
  const sendNow = async () => {
    setBusy(true);
    const sent = await translator
      .sendAsIs(props.environmentId, { threadId: props.threadId, messageId: props.messageId })
      .then(
        () => true,
        () => false,
      );
    setBusy(false);
    if (!sent) toastManager.add({ type: "error", title: gt`Couldn’t send it now. Try again.` });
  };
  return (
    <div
      role="status"
      className="flex items-center justify-end gap-1 text-xs text-muted-foreground"
    >
      {gt`Preparing the request…`}
      {allowed && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={busy}
          onClick={() => void sendNow()}
        >
          {gt`Send as it is`}
        </Button>
      )}
    </div>
  );
}

function Extras(props: JocaMessageExtrasProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const translation = props.role === "user" && props.text ? readJocaRequest(props.text) : null;
  if (props.role === "user" && props.request) return <RequestState {...props} />;
  if (!translation) return null;
  const review = () => {
    translator.seen(props.environmentId, translation.points);
    setOpen(true);
  };
  const count = translation.points.length;
  const title = count === 1 ? gt`I understood one thing` : gt`I understood ${{ count }} things`;
  return (
    <>
      <div className="flex justify-end">
        <Button type="button" variant="ghost-muted" size="compact" onClick={review}>
          {title}
        </Button>
      </div>
      {open && <Details {...translation} message={props} close={() => setOpen(false)} />}
    </>
  );
}
export const piece: JocaMessagePiece = { Extras };
