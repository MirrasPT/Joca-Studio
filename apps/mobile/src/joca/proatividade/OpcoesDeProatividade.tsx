import type { JocaProactivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { NumberField } from "../../components/ui/NumberField";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../features/settings/components/SettingsSwitchRow";

type Nivel = JocaProactivity["level"];
const NIVEIS: ReadonlyArray<Nivel> = ["passive", "balanced", "proactive"];

export function OpcoesDeProatividade(props: {
  readonly value: JocaProactivity;
  readonly onChange: (value: JocaProactivity) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const { value: proatividade, disabled = false } = props;
  const mudar = (patch: Partial<JocaProactivity>) => props.onChange({ ...proatividade, ...patch });
  const passivo = proatividade.level === "passive";

  const niveis: Record<Nivel, { readonly nome: string; readonly explicacao: string }> = {
    passive: {
      nome: gt`Passive`,
      explicacao: gt`Answers what you ask and brings back what its bots did for you. Never comes to you on its own.`,
    },
    balanced: {
      nome: gt`Balanced`,
      explicacao: gt`Tells you about news, finished work and blockers, suggests the next step and waits for your yes.`,
    },
    proactive: {
      nome: gt`Proactive`,
      explicacao: gt`Also gets ahead with safe reading, sorting and drafts, and suggests priorities. Nothing irreversible without your yes.`,
    },
  };

  return (
    <>
      <SettingsSection title={gt`Level`}>
        {NIVEIS.map((nivel, i) => (
          <ListChoiceRow
            key={nivel}
            label={niveis[nivel].nome}
            description={niveis[nivel].explicacao}
            selected={proatividade.level === nivel}
            disabled={disabled}
            separated={i > 0}
            onPress={() => {
              if (nivel !== proatividade.level) mudar({ level: nivel });
            }}
          />
        ))}
      </SettingsSection>
      <SettingsSection
        title={gt`When it may talk to you`}
        footer={
          passivo
            ? gt`What you asked its bots for always comes back to the chat. In passive mode, the rest only arrives as notices.`
            : gt`What you ask its bots for always comes back to the chat.`
        }
      >
        <SettingsSwitchRow
          label={gt`Tell me when a project's work finishes`}
          value={proatividade.wakeOnWorkerDone}
          disabled={disabled || passivo}
          onValueChange={(value) => mudar({ wakeOnWorkerDone: value })}
        />
        <SettingsSwitchRow
          label={gt`Bring questions and blockers to the chat`}
          value={proatividade.wakeOnWorkerBlocked}
          disabled={disabled || passivo}
          onValueChange={(value) => mudar({ wakeOnWorkerBlocked: value })}
        />
        <SettingsSwitchRow
          label={gt`Let routines talk to me in the chat`}
          value={proatividade.wakeOnRoutines}
          disabled={disabled || passivo}
          onValueChange={(value) => mudar({ wakeOnRoutines: value })}
        />
        <SettingsSwitchRow
          label={gt`Unstick stopped chats on their own («Continua.»)`}
          value={proatividade.autoNudgeStalled}
          disabled={disabled}
          onValueChange={(value) => mudar({ autoNudgeStalled: value })}
        />
      </SettingsSection>
      <SettingsSection
        title={gt`Interruptions per hour`}
        footer={gt`Quiet hours are set under Notices and routines.`}
      >
        <View className="px-4 py-3">
          <NumberField
            label={gt`Interruptions per hour`}
            min={1}
            max={30}
            disabled={disabled}
            value={proatividade.maxProactivePerHour}
            onValueChange={(value) => {
              if (value !== proatividade.maxProactivePerHour) mudar({ maxProactivePerHour: value });
            }}
          />
        </View>
      </SettingsSection>
    </>
  );
}
