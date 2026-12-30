import {
  EMPTY_TERM,
  type JocaTermDraft,
  termOfDraft,
  withoutTerm,
  withTerm,
} from "@t3tools/client-runtime/state/joca-compositor";
import {
  JOCA_TERMS_MAX,
  JOCA_TRANSLATOR_INSTRUCTIONS_MAX,
  type JocaTranslatorTerm,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { SearchTargetRow } from "../definicoes/alvo";

function OpenRow({
  id,
  title,
  detail,
  onPress,
}: {
  id: string;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <SearchTargetRow ids={[id]}>
      <Pressable
        nativeID={id}
        accessibilityRole="button"
        className="min-h-14 justify-center gap-1 px-4 py-3 active:opacity-70"
        onPress={onPress}
      >
        <Text textRole="body" className="text-foreground">
          {title}
        </Text>
        <Text textRole="footnote" numberOfLines={2} className="text-foreground-muted">
          {detail}
        </Text>
      </Pressable>
    </SearchTargetRow>
  );
}

function Action({
  label,
  name,
  danger = false,
  disabled = false,
  onPress,
}: {
  label: string;
  /** What a screen reader hears when the label alone does not say which row it is. */
  name?: string;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      className="min-h-11 justify-center px-2 active:opacity-70 disabled:opacity-40"
      onPress={onPress}
    >
      <Text className={danger ? "text-danger-foreground" : "text-foreground"}>{label}</Text>
    </Pressable>
  );
}

export function Instructions({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const title = gt`Your instructions`;
  const help = gt`How you want requests written and explained.`;
  return (
    <>
      <OpenRow
        id="tradutor-instrucoes"
        title={title}
        detail={value || help}
        onPress={() => setDraft(value)}
      />
      {draft !== null && (
        <Sheet title={title} fullHeight onClose={() => setDraft(null)}>
          <SheetScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
            <ListInputRow
              accessibilityLabel={title}
              placeholder={gt`For example: explain it as you would to a designer, and avoid server jargon.`}
              value={draft}
              multiline
              onChangeText={(next) => setDraft(next.slice(0, JOCA_TRANSLATOR_INSTRUCTIONS_MAX))}
            />
            <View className="flex-row justify-end px-2">
              <Action
                label={gt`Save`}
                onPress={() => {
                  onChange(draft.trim());
                  setDraft(null);
                }}
              />
            </View>
          </SheetScrollView>
        </Sheet>
      )}
    </>
  );
}

/** The person's own vocabulary. It follows them between machines, and their chats edit it too. */
export function Terms({
  terms,
  onChange,
}: {
  terms: ReadonlyArray<JocaTranslatorTerm>;
  onChange: (next: ReadonlyArray<JocaTranslatorTerm>) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<JocaTermDraft>(EMPTY_TERM);
  const [editing, setEditing] = useState<string | null>(null);
  const made = termOfDraft(draft);
  const next = made && withTerm(terms, made, editing);
  const ready = next !== null && next.length <= JOCA_TERMS_MAX;
  const clear = () => {
    setDraft(EMPTY_TERM);
    setEditing(null);
  };
  const title = gt`Your terms`;
  const field = (key: keyof JocaTermDraft, label: string) => (
    <ListInputRow
      label={label}
      value={draft[key]}
      multiline={key === "meaning"}
      onChangeText={(text) => setDraft({ ...draft, [key]: text })}
    />
  );
  return (
    <>
      <OpenRow
        id="tradutor-termos"
        title={title}
        detail={
          terms.map(({ said, term }) => `${said} → ${term}`).join(" · ") ||
          gt`What you call things and their technical name. Your chats and assistants can add and improve them too.`
        }
        onPress={() => setOpen(true)}
      />
      {open && (
        <Sheet
          title={title}
          fullHeight
          onClose={() => {
            setOpen(false);
            clear();
          }}
        >
          <SheetScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
            {field("said", gt`How I say it`)}
            {field("term", gt`Technical term`)}
            {field("meaning", gt`Explanation (optional)`)}
            <View className="flex-row justify-end px-2">
              {editing !== null && <Action label={gt`Cancel`} onPress={clear} />}
              <Action
                label={editing === null ? gt`Add term` : gt`Save term`}
                disabled={!ready}
                onPress={() => {
                  if (!ready) return;
                  onChange(next);
                  clear();
                }}
              />
            </View>
            {terms.map((item) => (
              <View key={item.said} className="min-h-14 flex-row items-center px-4 py-3">
                <View className="min-w-0 flex-1">
                  <Text textRole="body" className="text-foreground">
                    {item.said} → {item.term}
                  </Text>
                  {item.meaning && (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {item.meaning}
                    </Text>
                  )}
                </View>
                <Action
                  label={gt`Edit`}
                  name={gt`Edit the term ${{ said: item.said }}`}
                  onPress={() => {
                    setDraft({ ...EMPTY_TERM, ...item });
                    setEditing(item.said);
                  }}
                />
                <Action
                  danger
                  label={gt`Delete`}
                  name={gt`Delete the term ${{ said: item.said }}`}
                  onPress={() => {
                    onChange(withoutTerm(terms, item.said));
                    if (editing === item.said) clear();
                  }}
                />
              </View>
            ))}
          </SheetScrollView>
        </Sheet>
      )}
    </>
  );
}
