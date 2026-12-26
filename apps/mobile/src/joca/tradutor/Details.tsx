import { useAtomValue } from "@effect/atom-react";
import type { JocaMessageExtrasProps } from "@t3tools/client-runtime/state/joca-compositor";
import type { JocaTranslationPoint } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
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
    <Sheet title={title} fullHeight onClose={close} dismissDisabled={busy}>
      <SheetScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
        <View className="gap-4 p-4">
          <Text textRole="body" className="text-foreground">
            {original}
          </Text>
          {technical && (
            <View>
              <Text
                textRole="footnote"
                className="text-foreground-muted"
              >{gt`Version the agent follows, changed by you`}</Text>
              <Text textRole="body" className="text-foreground">
                {technical}
              </Text>
            </View>
          )}
          {allowed && (
            <Text
              textRole="footnote"
              className="text-foreground-muted"
            >{gt`Choose a point to correct it.`}</Text>
          )}
          {points.map((point, index) => (
            <Pressable
              key={point.said + point.term}
              disabled={!allowed || busy}
              accessibilityRole={allowed ? "button" : "text"}
              accessibilityState={{ selected: selected === index }}
              className="gap-1 py-2 active:opacity-70"
              onPress={() => choose(index)}
            >
              {[point.said, point.technical, point.meaning].map((value, column) =>
                value ? (
                  <View key={labels[column]}>
                    <Text textRole="footnote" className="text-foreground-muted">
                      {labels[column]}
                    </Text>
                    <Text textRole="body" className="text-foreground">
                      {value}
                    </Text>
                  </View>
                ) : null,
              )}
            </Pressable>
          ))}
          {question && (
            <Text textRole="body" className="text-foreground">
              {question}
            </Text>
          )}
          {suggestion && (
            <View>
              <Text
                textRole="footnote"
                className="text-foreground-muted"
              >{gt`Suggestion only`}</Text>
              <Text textRole="body" className="text-foreground">
                {suggestion}
              </Text>
            </View>
          )}
          {selected !== null && (
            <>
              <Text textRole="body" className="text-foreground">
                {points[selected]?.said}
              </Text>
              <ListInputRow
                label={gt`What I meant`}
                value={correction}
                multiline
                onChangeText={change}
                disabled={busy}
              />
              {failed && (
                <Text
                  accessibilityRole="alert"
                  className="text-danger-foreground"
                >{gt`Couldn’t send the correction. Try again.`}</Text>
              )}
              <Pressable
                accessibilityRole="button"
                className="min-h-11 justify-center active:opacity-70"
                disabled={busy || !correction.trim()}
                onPress={() => void submit()}
              >
                <Text className="text-foreground">{gt`Send correction`}</Text>
              </Pressable>
            </>
          )}
          {undo && (
            <Pressable
              accessibilityRole="button"
              className="min-h-11 justify-center active:opacity-70"
              onPress={undo}
            >
              <Text className="text-foreground">{gt`Undo`}</Text>
            </Pressable>
          )}
        </View>
      </SheetScrollView>
    </Sheet>
  );
}
