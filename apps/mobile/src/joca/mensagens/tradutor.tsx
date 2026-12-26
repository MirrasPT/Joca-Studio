import { useAtomValue } from "@effect/atom-react";
import type { JocaMessageExtrasProps } from "@t3tools/client-runtime/state/joca-compositor";
import { readJocaRequest } from "@t3tools/shared/jocaTradutor";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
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
      <AppText textRole="footnote" className="self-end text-right text-foreground-muted">
        {request.problem === "model"
          ? gt`The chosen translation model isn’t available on this machine. The agent got your original request.`
          : gt`Couldn’t translate. The agent got your original request.`}
      </AppText>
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
    if (!sent) Dialog.alert(gt`Couldn’t send it now. Try again.`);
  };
  return (
    <View className="flex-row flex-wrap items-center justify-end gap-3">
      <AppText
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className="text-foreground-muted"
      >
        {gt`Preparing the request…`}
      </AppText>
      {allowed && (
        <Pressable
          accessibilityRole="button"
          className="min-h-11 justify-center active:opacity-70 disabled:opacity-40"
          disabled={busy}
          onPress={() => void sendNow()}
        >
          <AppText textRole="footnote" className="text-foreground">
            {gt`Send as it is`}
          </AppText>
        </Pressable>
      )}
    </View>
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
      <Pressable
        accessibilityRole="button"
        className="min-h-11 justify-center self-end active:opacity-70"
        onPress={review}
      >
        <AppText textRole="footnote" className="text-foreground-muted">
          {title}
        </AppText>
      </Pressable>
      {open && <Details {...translation} message={props} close={() => setOpen(false)} />}
    </>
  );
}
export const piece: JocaMessagePiece = { Extras };
