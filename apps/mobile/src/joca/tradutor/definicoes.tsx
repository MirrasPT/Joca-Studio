import { useAtomValue } from "@effect/atom-react";
import { fastModelNames, translatorModels } from "@t3tools/client-runtime/state/joca-compositor";
import type {
  EnvironmentId,
  ThreadId,
  JocaCorrection,
  JocaTranslatorMode,
  JocaPersonSettings,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useServerConfigs, useThreadShells } from "../../state/entities";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import { SearchTargetRow } from "../definicoes/alvo";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { Instructions, Terms } from "./termos";
import { translator, useTranslationOptions, useTranslatorMachines } from "./rpc";

interface Choice<T> {
  label: string;
  value: T;
}
function Picker<T>({
  title,
  items,
  current,
  onChange,
  id,
}: {
  title: string;
  items: ReadonlyArray<Choice<T>>;
  current: string;
  onChange: (value: T) => void;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <SearchTargetRow ids={id === undefined ? [] : [id]}>
      <Pressable
        nativeID={id}
        accessibilityRole="button"
        className="min-h-14 flex-row flex-wrap items-center justify-between gap-2 px-4 py-3 active:opacity-70"
        onPress={() => setOpen(true)}
      >
        <Text textRole="body" className="text-foreground">
          {title}
        </Text>
        <Text textRole="footnote" className="shrink text-foreground-muted">
          {current}
        </Text>
      </Pressable>
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <SheetScrollView>
            {items.map((item) => (
              <ListChoiceRow
                key={item.label}
                label={item.label}
                selected={item.label === current}
                onPress={() => {
                  setOpen(false);
                  onChange(item.value);
                }}
              />
            ))}
          </SheetScrollView>
        </Sheet>
      )}
    </SearchTargetRow>
  );
}
function useModes(): Choice<JocaTranslatorMode>[] {
  const gt = useGT();
  return [
    { value: "auto", label: gt`Automatic` },
    { value: "button", label: gt`Button only` },
    { value: "off", label: gt`Off` },
  ];
}
function useError() {
  const gt = useGT();
  return () => Dialog.alert(gt`Couldn’t save the change`);
}
function Overrides({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const gt = useGT();
  const report = useError();
  const { options } = useTranslationOptions(environmentId, threadId);
  const canSet = useAtomValue(translator.set.permissionAtom(environmentId));
  const modes = useModes();
  if (!options || !canSet) return null;
  const inherited = gt`Use inherited setting`;
  const choices = [{ value: null, label: inherited }, ...modes];
  const row = (scope: "chat" | "assistant", title: string) => (
    <Picker
      title={title}
      items={choices}
      current={modes.find((item) => item.value === options[scope])?.label ?? inherited}
      onChange={(mode) =>
        void translator.preferences({ environmentId, threadId }, { scope, mode }).catch(report)
      }
    />
  );
  return (
    <>
      {row("chat", gt`Only this chat`)}
      {options.assistantName && row("assistant", gt`Assistant ${{ name: options.assistantName }}`)}
    </>
  );
}
/** What the person corrected, per project. The model reads it as a hint for the next requests. */
function Corrections({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const report = useError();
  const [items, setItems] = useState<ReadonlyArray<JocaCorrection>>([]);
  const canRead = useAtomValue(translator.correctionsPermission(environmentId));
  const canForget = useAtomValue(translator.forget.permissionAtom(environmentId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list lives on the machine
  useEffect(() => {
    if (!canRead) return;
    let shown = true;
    void translator.corrections(environmentId).then(
      (next) => shown && setItems(next),
      () => console.warn("[joca] Corrections unavailable"),
    );
    return () => {
      shown = false;
    };
  }, [canRead, environmentId]);
  const remove = async ({ projectId, said }: JocaCorrection) => {
    try {
      await translator.forgetCorrection(environmentId, { projectId, said });
      setItems((current) =>
        current.filter((item) => item.projectId !== projectId || item.said !== said),
      );
    } catch {
      report();
    }
  };
  return items.map((item) => (
    <View
      key={item.projectId + item.said}
      className="min-h-14 flex-row items-center gap-3 px-4 py-3"
    >
      <View className="min-w-0 flex-1">
        <Text textRole="body" className="text-foreground">
          {item.said}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {item.correction} · {item.project}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Delete the correction for ${{ said: item.said }}`}
        className="min-h-11 justify-center active:opacity-70 disabled:opacity-40"
        disabled={!canForget}
        onPress={() => void remove(item)}
      >
        <Text className="text-danger-foreground">{gt`Delete`}</Text>
      </Pressable>
    </View>
  ));
}
function Settings() {
  const gt = useGT();
  const report = useError();
  const person = usePersonSettings();
  const change = (patch: Partial<JocaPersonSettings>) =>
    void personSync.change(patch).catch(report);
  const modes = useModes();
  const explanations: Choice<JocaPersonSettings["jocaTranslatorExplanations"]>[] = [
    { value: "new", label: gt`Only new terms` },
    { value: "all", label: gt`All terms` },
    { value: "none", label: gt`No terms` },
  ];
  const details: Choice<JocaPersonSettings["jocaTranslatorDetail"]>[] = [
    { value: "short", label: gt`Short` },
    { value: "long", label: gt`Longer, with an example` },
  ];
  const configs = useServerConfigs();
  const providers = [...configs.values()].flatMap((config) => config.providers);
  const model = person.jocaTranslatorModel;
  const names = fastModelNames(configs.values());
  const fast = names ? gt`Fast model (${{ names }})` : gt`Fast model`;
  const offered = translatorModels(providers, model);
  const models: Choice<JocaPersonSettings["jocaTranslatorModel"]>[] = [
    { label: fast, value: "fast" },
    ...offered,
  ];
  const machines = useTranslatorMachines();
  const chats = useThreadShells();
  const [selected, setSelected] = useState<string>("");
  const targets = chats.map((chat) => ({
    label: chat.title + " · " + chat.id.slice(-6),
    value: JSON.stringify([chat.environmentId, chat.id]),
    chat,
  }));
  const target = targets.find((item) => item.value === selected);
  return (
    <ListSection
      title={gt`Request translator`}
      footer={gt`The agent receives both versions. Your words take priority. The translation model reads your request and the last messages of the chat. What you correct appears below, and you can delete it.`}
    >
      <Picker
        id="tradutor-modo"
        title={gt`When to translate`}
        items={modes}
        current={modes.find((item) => item.value === person.jocaTranslatorMode)?.label ?? ""}
        onChange={(jocaTranslatorMode) => change({ jocaTranslatorMode })}
      />
      <Picker
        id="tradutor-modelo"
        title={gt`Translation model`}
        items={models}
        current={offered.find((item) => item.current)?.label ?? fast}
        onChange={(jocaTranslatorModel) => change({ jocaTranslatorModel })}
      />
      <Picker
        id="tradutor-explicacoes"
        title={gt`Terms to explain`}
        items={explanations}
        current={
          explanations.find((item) => item.value === person.jocaTranslatorExplanations)?.label ?? ""
        }
        onChange={(jocaTranslatorExplanations) => change({ jocaTranslatorExplanations })}
      />
      {person.jocaTranslatorExplanations !== "none" && (
        <Picker
          id="tradutor-detalhe"
          title={gt`Length of explanations`}
          items={details}
          current={details.find((item) => item.value === person.jocaTranslatorDetail)?.label ?? ""}
          onChange={(jocaTranslatorDetail) => change({ jocaTranslatorDetail })}
        />
      )}
      <Instructions
        value={person.jocaTranslatorInstructions}
        onChange={(jocaTranslatorInstructions) => change({ jocaTranslatorInstructions })}
      />
      <Terms
        terms={person.jocaTranslatorTerms}
        onChange={(jocaTranslatorTerms) => change({ jocaTranslatorTerms })}
      />
      {targets.length > 0 && (
        <Picker
          title={gt`Chat or assistant exceptions`}
          items={targets}
          current={target?.label ?? gt`Choose a chat`}
          onChange={setSelected}
        />
      )}
      {target && <Overrides environmentId={target.chat.environmentId} threadId={target.chat.id} />}
      {machines.map((environmentId) => (
        <Corrections key={environmentId} environmentId={environmentId} />
      ))}
    </ListSection>
  );
}
export const renderSection: JocaSettingsRenderer = () => <Settings />;
