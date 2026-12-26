import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";

/** Two versions of the same thing: the new one is shown and what was written here is kept. */
export function MudouNoutroAparelho(props: {
  readonly nova: string;
  readonly onUsarNova: () => void;
  readonly onFicarComAMinha: () => void;
}) {
  const gt = useGT();
  return (
    <View accessibilityLiveRegion="polite" className="gap-2 rounded-xl border border-border p-3">
      <Text className="text-sm font-t3-medium text-foreground">
        {gt`It changed on another device`}
      </Text>
      <Text className="text-xs text-foreground-muted">
        {gt`This is the new version. What you wrote is still in the box.`}
      </Text>
      <Text
        selectable
        accessibilityLabel={`${gt`New version`}: ${props.nova === "" ? gt`(empty)` : props.nova}`}
        className="text-sm text-foreground"
      >
        {props.nova === "" ? gt`(empty)` : props.nova}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button label={gt`Use the new version`} onPress={props.onUsarNova} />
        <Button label={gt`Keep mine`} tone="primary" onPress={props.onFicarComAMinha} />
      </View>
    </View>
  );
}
