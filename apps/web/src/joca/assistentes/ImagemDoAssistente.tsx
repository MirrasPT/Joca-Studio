import type { EnvironmentId, JocaAssistant } from "@t3tools/contracts";
import { useState, useSyncExternalStore } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import { ProjectIconGlyph } from "../../components/ProjectFavicon";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
import { cn } from "../../lib/utils";
import { OlhoJoca } from "../olho/OlhoJoca";

const TAMANHO = {
  linha: { caixa: "size-8 rounded-md text-sm", icone: "size-5", olho: "26px" },
  pagina: { caixa: "size-16 rounded-xl text-2xl", icone: "size-9", olho: "48px" },
} as const;

const janelaVisivel = () => getDocumentActivity().visible;

/** Decorative: the name is always written next to it. */
export function ImagemDoAssistente(props: {
  readonly environmentId: EnvironmentId;
  readonly assistente: Pick<JocaAssistant, "id" | "name" | "image">;
  readonly tamanho?: keyof typeof TAMANHO;
}) {
  const { environmentId, assistente } = props;
  const { image } = assistente;
  const tamanho = TAMANHO[props.tamanho ?? "linha"];
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-muted font-medium text-muted-foreground",
        tamanho.caixa,
      )}
    >
      {image?.kind === "builtin" ? (
        <OlhoJoca fase="idle" largura={tamanho.olho} />
      ) : image?.kind === "icon" ? (
        <ProjectIconGlyph
          icon={{ kind: "lucide", name: image.name, color: "gray" }}
          className={tamanho.icone}
        />
      ) : (
        <>
          {(Array.from(assistente.name.trim())[0] ?? "").toLocaleUpperCase()}
          {image?.kind === "file" ? (
            <Ficheiro
              key={image.revision}
              environmentId={environmentId}
              assistantId={assistente.id}
              revision={image.revision}
            />
          ) : null}
        </>
      )}
    </span>
  );
}

function Ficheiro(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: JocaAssistant["id"];
  readonly revision: string;
}) {
  const [falhou, setFalhou] = useState(false);
  const visivel = useSyncExternalStore(subscribeDocumentActivity, janelaVisivel);
  const url = useAssetUrlState(props.environmentId, {
    _tag: "assistant-image",
    assistantId: props.assistantId,
    revision: props.revision,
  });
  if (url._tag !== "Success" || falhou) return null;
  return (
    <img
      src={url.url}
      alt=""
      decoding="async"
      draggable={false}
      // The browser only advances a GIF it paints, and Electron does not throttle a hidden window.
      className={cn("absolute inset-0 size-full bg-muted object-cover", !visivel && "invisible")}
      onError={() => setFalhou(true)}
    />
  );
}
