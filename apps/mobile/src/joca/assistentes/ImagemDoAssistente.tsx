import type { EnvironmentId, JocaAssistant } from "@t3tools/contracts";
import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { projectIconColorClassNames, resolveProjectIconSymbol } from "../../lib/projectIcon";
import { useImageAssetUrlState } from "../../state/assets";
import { OlhoJoca } from "../olho/OlhoJoca";

/** Decorative: the name is always written next to it. */
export function ImagemDoAssistente(props: {
  readonly environmentId: EnvironmentId;
  readonly assistant: Pick<JocaAssistant, "id" | "name" | "image">;
  readonly size?: number;
}) {
  const { environmentId, assistant } = props;
  const { image } = assistant;
  const size = props.size ?? 44;
  // Only some of the computer's icons have a phone symbol; the others show the letter.
  const symbol =
    image?.kind === "icon"
      ? resolveProjectIconSymbol({ kind: "lucide", name: image.name, color: "gray" })
      : null;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="shrink-0 items-center justify-center overflow-hidden bg-subtle-strong"
      style={{ width: size, height: size, borderRadius: size * 0.25 }}
    >
      {image?.kind === "builtin" ? (
        <OlhoJoca fase="idle" width={size * 0.8} />
      ) : symbol !== null ? (
        <SymbolView
          name={symbol.name}
          size={size * 0.55}
          tintColorClassName={projectIconColorClassNames(symbol.color).tint}
          type="monochrome"
        />
      ) : (
        <Text
          allowFontScaling={false}
          className="font-t3-medium text-foreground-secondary"
          style={{ fontSize: size * 0.45, lineHeight: size * 0.6 }}
        >
          {(Array.from(assistant.name.trim())[0] ?? "").toLocaleUpperCase()}
        </Text>
      )}
      {image?.kind === "file" ? (
        <Ficheiro
          key={image.revision}
          environmentId={environmentId}
          assistantId={assistant.id}
          revision={image.revision}
          size={size}
        />
      ) : null}
    </View>
  );
}

function Ficheiro(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: JocaAssistant["id"];
  readonly revision: string;
  readonly size: number;
}) {
  const [falhou, setFalhou] = useState(false);
  const url = useImageAssetUrlState(props.environmentId, {
    _tag: "assistant-image",
    assistantId: props.assistantId,
    revision: props.revision,
  });
  // The address expires, the picture does not: its revision names it in the cache, so it still
  // shows with the machine off.
  const cacheKey = `assistant:${props.environmentId}:${props.assistantId}:${props.revision}`;
  if (falhou) return null;
  return (
    <Image
      source={url._tag === "Success" ? { uri: url.url, cacheKey } : null}
      cachePolicy="memory-disk"
      contentFit="cover"
      style={{ position: "absolute", width: props.size, height: props.size }}
      onError={() => setFalhou(true)}
    />
  );
}
