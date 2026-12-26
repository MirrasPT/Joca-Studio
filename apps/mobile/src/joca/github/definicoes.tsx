import { View } from "react-native";

import { useAmbienteDoJoca } from "../avisos/rpc";
import { SearchTargetRow } from "../definicoes/alvo";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { GithubSection } from "./GithubSection";

function OnTheHomeMachine() {
  const environmentId = useAmbienteDoJoca();
  return environmentId === null ? null : (
    <View className="gap-6">
      <GithubSection key={environmentId} environmentId={environmentId} />
    </View>
  );
}

export const renderSection: JocaSettingsRenderer = () => (
  <SearchTargetRow ids={["joca-github-account", "joca-github-projects"]}>
    <OnTheHomeMachine />
  </SearchTargetRow>
);
