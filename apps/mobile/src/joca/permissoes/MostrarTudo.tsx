import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { useWholeRequest } from "./inteiro";

/** Under a request whose card hides something: the yes only comes once all of it was shown. */
export function ShowWhole(props: {
  readonly reading: ReturnType<typeof useWholeRequest>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { reading } = props;
  if (reading.shown) return null;
  if (reading.error !== null) {
    return (
      <View className="items-start gap-2">
        <Text className="text-xs text-foreground-muted" accessibilityRole="alert">
          {reading.error}
        </Text>
        <Button label={gt`Try again`} size="compact" onPress={reading.again} />
      </View>
    );
  }
  // On its way: without a word a slow link looks like a card that is stuck.
  if (reading.busy) {
    return <Text className="text-xs text-foreground-muted">{gt`Loading…`}</Text>;
  }
  if (!reading.canShow) return null;
  return (
    <View className="items-start gap-2">
      <Text className="text-xs text-foreground-muted">
        {gt`Part of this is hidden because it may be a password. To approve it, show all of it first.`}
      </Text>
      <Button
        label={gt`Show all`}
        size="compact"
        disabled={props.disabled}
        onPress={reading.show}
      />
    </View>
  );
}
