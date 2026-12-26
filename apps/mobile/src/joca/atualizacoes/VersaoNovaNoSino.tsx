// Joca Studio (ATUALIZAR): o sinal de versão nova no sino. Um toque pergunta se atualiza agora.
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { jocaTexto_t } from "../i18n/texto";
import { perguntarSeAtualiza, useVersaoNova } from "./aoAbrir";

export function VersaoNovaNoSino() {
  const release = useVersaoNova();
  if (release === null) return null;
  const titulo = jocaTexto_t("A new version is available");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${titulo}, ${release.versao}`}
      className="min-h-11 flex-row items-start gap-3 py-2"
      onPress={() => perguntarSeAtualiza(release)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View className="pt-0.5">
        <SymbolView
          name="arrow.up.circle"
          size={16}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-t3-medium text-foreground">{titulo}</Text>
        <Text className="text-xs text-foreground-muted">{release.versao}</Text>
      </View>
    </Pressable>
  );
}
