import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";

export function NaoFicouGravado(props: {
  readonly falha: string | null;
  readonly ocupado: boolean;
  /** Absent when the choice can't be sent again. */
  readonly onRepetir: (() => void) | undefined;
  readonly onDesistir: () => void;
}) {
  const gt = useGT();
  if (props.falha === null) return null;
  return (
    <View className="gap-2">
      <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
        {gt`It wasn't saved: ${{ reason: props.falha }}`}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button label={gt`Discard`} disabled={props.ocupado} onPress={props.onDesistir} />
        {props.onRepetir === undefined ? null : (
          <Button
            label={gt`Try again`}
            tone="primary"
            disabled={props.ocupado}
            onPress={props.onRepetir}
          />
        )}
      </View>
    </View>
  );
}
