import { useGT } from "gt-react-native";

import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
// JOCA: M-B3.11
import { AppFechada } from "../../joca/avisos/AppFechada";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsNotificationsRouteScreen() {
  const gt = useGT();
  return (
    <SettingsScreen title={gt`Notifications`}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerClassName="px-5 pt-4">
        {/* JOCA: M-B3.11 */}
        <AppFechada
          comoEsta={gt`Notices from your computer arrive here, also with the app closed.`}
        />
      </ScrollView>
    </SettingsScreen>
  );
}
