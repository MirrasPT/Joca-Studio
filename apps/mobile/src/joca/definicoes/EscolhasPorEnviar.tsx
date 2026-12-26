import { useAtomValue } from "@effect/atom-react";
import { personChoiceName } from "@t3tools/client-runtime/state/joca-definicoes";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { environmentCatalog } from "../../connection/catalog";
import { settingsText, usePersonSyncStatus } from "./pessoa";

/** Choices of the person that did not reach every connected machine, and what to do about it. */
export function EscolhasPorEnviar() {
  const gt = useGT();
  const { pending, unsendable } = usePersonSyncStatus();
  const { entries } = useAtomValue(environmentCatalog.catalogValueAtom);
  if (pending.length === 0 && unsendable.length === 0) return null;
  const names = (keys: ReadonlyArray<string>) =>
    keys.map((key) => settingsText(personChoiceName(key))).join(", ");
  const line = ({ environmentId, reason, keys }: (typeof pending)[number]) => {
    const machine = entries.get(environmentId)?.target.label ?? environmentId;
    const settings = names(keys);
    switch (reason) {
      case "retrying":
        return gt`${{ machine }} did not take these yet, and the app keeps trying: ${{ settings }}.`;
      case "outdated":
        return gt`${{ machine }} has an older version of the app. Update it there to share your choices.`;
      case "denied":
        return gt`This device may not change settings on ${{ machine }}, so your choices do not go there.`;
      case "partial":
        return gt`${{ machine }} does not know these yet: ${{ settings }}. Update the app there.`;
    }
  };
  return (
    <View className="gap-1 px-2" accessibilityLiveRegion="polite">
      <Text textRole="label" className="font-joca-extrabold text-foreground">
        {gt`Choices still to send`}
      </Text>
      {pending.map((one) => (
        <Text key={one.environmentId} textRole="footnote" className="text-foreground-muted">
          {line(one)}
        </Text>
      ))}
      {unsendable.length > 0 ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Too big to send, so they stay on this device: ${{ settings: names(unsendable) }}.`}
        </Text>
      ) : null}
    </View>
  );
}
