import type { JocaScreenPreparationPolicy } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import type { JocaSettingsRenderer } from "../definicoes/tipos";

function SeccaoGravacaoEcraMovel() {
  const gt = useGT();
  const { jocaScreenPreparation: policy } = usePersonSettings();
  const mudar = (next: JocaScreenPreparationPolicy) => {
    void personSync.change({ jocaScreenPreparation: next }).catch(() => {
      Dialog.alert(gt`Couldn't save the change`);
    });
  };
  const opcoes: ReadonlyArray<{
    readonly value: JocaScreenPreparationPolicy;
    readonly label: string;
    readonly description: string;
  }> = [
    {
      value: "gemini-if-connected",
      label: gt`Gemini, if connected`,
      description: gt`With Gemini connected, Google receives the video without sound, the text of what you said, your clicks, and the name of the program and window. Your voice is not sent to Google: the computer where the chat runs turns it into text. Without Gemini, everything is prepared there. With transcript clean-up on, its model also gets the part of the text you keep, when you send.`,
    },
    {
      value: "antigravity",
      label: gt`Antigravity`,
      description: gt`Antigravity sends to Google, with the account signed in to it, the video without sound, the text of what you said, your clicks, and the name of the program and window. Your voice is not sent to Google: the computer where the chat runs turns it into text. With transcript clean-up on, its model also gets the part of the text you keep, when you send.`,
    },
    {
      value: "local",
      label: gt`Always on this computer`,
      description: gt`Nothing goes to Google: the pictures and the text are prepared on the computer where the chat runs.`,
    },
  ];

  return (
    <ListSection title={gt`Screen recording`}>
      {opcoes.map(({ value, label, description }) => (
        <ListChoiceRow
          key={value}
          label={label}
          description={description}
          selected={policy === value}
          onPress={() => mudar(value)}
        />
      ))}
      <View className="px-4 py-3">
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Screen recording from phone is not available yet. Your preparation preference syncs with your computers.`}
        </Text>
      </View>
    </ListSection>
  );
}

export const renderSection: JocaSettingsRenderer = (section) =>
  section.id === "screen-recording" ? <SeccaoGravacaoEcraMovel /> : null;
