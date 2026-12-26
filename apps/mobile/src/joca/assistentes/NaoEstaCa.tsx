import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";

export function NaoEstaCa(props: { readonly loading: boolean }) {
  const gt = useGT();
  return props.loading ? (
    <View accessible accessibilityLabel={gt`Loading assistants`} className="items-center py-12">
      <AppActivityIndicator />
    </View>
  ) : (
    <EmptyState
      variant="plain"
      title={gt`This assistant isn't here`}
      detail={gt`It was deleted, or it lives on a machine this device doesn't know.`}
    />
  );
}
