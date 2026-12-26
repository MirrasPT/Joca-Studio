// JOCA: VOZ-LIVE — sharing the screen in the voice conversation. Nothing is shared until the person
// picks a screen, window or area, and it ends with the conversation. Only the desktop app can: a
// browser cannot keep password managers out of the picture.
import { eGestorDePasswords } from "@t3tools/shared/jocaPartilha";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { toastManager } from "../../components/ui/toast";
import { ponteDoEcra } from "../ecra/ponte";
import { SeletorFonte, type ChosenScreenTarget } from "../ecra/SeletorFonte";
import { abrirCaptura, type CapturaDoEcra } from "./capturaDoEcra";
import { textoDoEcra } from "~/joca/i18n/texto";

/** What of the screen goes with something said. */
export interface DoEcra {
  readonly imagens: ReadonlyArray<File>;
  /** Added after the person's words, so the agent knows what the pictures are. */
  readonly nota: string | null;
}

const semNada = () => {};

export function usePartilhaDoEcra() {
  const gt = useGT();
  const ponte = ponteDoEcra();
  const disponivel = typeof ponte?.look === "function";
  const [aEscolher, setAEscolher] = useState(false);
  /** What is being shared, in the person's words; null while nothing is. */
  const [alvo, setAlvo] = useState<string | null>(null);
  const captura = useRef<CapturaDoEcra | null>(null);
  // The newest choice wins: stopping also gives up one that is still opening.
  const vez = useRef(0);

  const parar = useStableCallback(() => {
    vez.current += 1;
    captura.current?.parar();
    captura.current = null;
    setAlvo(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the screen stops being shared when its conversation ends
  useEffect(() => parar, [parar]);

  const acabou = useStableCallback((porque?: "ecras") => {
    // Told once: two looks of the same picture may both find the change.
    if (captura.current === null) return;
    parar();
    if (porque === "ecras") {
      toastManager.add({
        type: "warning",
        title: gt`Screen sharing stopped`,
        description: gt`Your screens changed. Share again to go on.`,
      });
    }
  });

  const comecar = async (escolha: ChosenScreenTarget) => {
    setAEscolher(false);
    parar();
    const minha = vez.current;
    const { sourceId, kind, displayBounds, regionBounds } = escolha;
    const area =
      kind === "window" ? null : ((kind === "region" ? regionBounds : displayBounds) ?? null);
    const ecraDaZona = kind === "region" ? (displayBounds ?? null) : null;
    const falhou = (description: string) => {
      toastManager.add({
        type: "error",
        title: gt`Could not share your screen`,
        description: textoDoEcra(description),
      });
    };
    if (!ponte || sourceId === null || (kind !== "window" && area === null)) {
      return falhou("The screen could not be captured.");
    }
    // A promise chain: the React Compiler does not take a try with a throw or a choice inside it.
    const aberta = await abrirCaptura(ponte, { sourceId, area, ecraDaZona }, acabou).catch(
      (erro: unknown) => falhou(erro instanceof Error ? erro.message : String(erro)),
    );
    if (!aberta) return;
    if (minha !== vez.current) return aberta.parar();
    captura.current = aberta;
    setAlvo(escolha.label);
  };

  /** Undefined while nothing is shared, so what is said leaves at once. */
  const pedir = (texto: string): Promise<DoEcra> | undefined =>
    captura.current?.pedir(texto).then(({ ficheiros, agora, anel }) => ({
      imagens: ficheiros,
      nota:
        ficheiros.length === 0
          ? null
          : [
              agora
                ? gt`[Shared screen attached; the last picture is how it looks now.]`
                : gt`[Shared screen attached: what showed since the last picture. It now looks as before.]`,
              ...(anel ? [gt`[The circle marks the pointer.]`] : []),
            ].join(" "),
    }));

  const seletor = aEscolher ? (
    <SeletorFonte
      open
      onOpenChange={setAEscolher}
      onChoose={(escolha) => void comecar(escolha)}
      confirmLabel={gt`Share screen`}
      hides={(fonte) => eGestorDePasswords(fonte.name)}
      windowsOnly={/linux/i.test(navigator.platform)}
      cloudNotice={null}
      onAckCloudNotice={semNada}
      videoTool={null}
      onChangeVideoTool={semNada}
      drafts={[]}
      onRecoverDraft={semNada}
      onDiscardDraft={semNada}
    />
  ) : null;

  return { disponivel, alvo, escolher: () => setAEscolher(true), parar, pedir, seletor };
}
