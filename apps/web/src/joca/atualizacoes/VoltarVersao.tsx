// Joca Studio — «Voltar à versão anterior» nas Definições → Acerca de. Só onde há um atualizador que o
// sabe fazer (a app de computador instalada); noutro lado não aparece nada.
import { JocaGoBackResult, JocaPreviousVersion, type JocaGoBackFailure } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { textoDoEcra } from "../i18n/texto";

interface Ponte {
  readonly previous: () => Promise<unknown>;
  readonly goBack: (version: string) => Promise<unknown>;
}

function ponte(): Ponte | undefined {
  if (typeof window === "undefined") return undefined;
  const bridge = (window as unknown as { jocaDesktop?: { atualizacoes?: Partial<Ponte> } })
    .jocaDesktop?.atualizacoes;
  return typeof bridge?.previous === "function" && typeof bridge.goBack === "function"
    ? (bridge as Ponte)
    : undefined;
}

const decodeAnterior = Schema.decodeUnknownOption(JocaPreviousVersion);
const decodeResultado = Schema.decodeUnknownOption(JocaGoBackResult);

export function JocaVoltarVersaoRow() {
  const gt = useGT();
  // `null` enquanto não se sabe; "erro" quando não se conseguiu ver.
  const [anterior, setAnterior] = useState<JocaPreviousVersion | "erro" | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [aVoltar, setAVoltar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the previous version once from the desktop main process (IPC, no atom for it)
  useEffect(() => {
    let cancelado = false;
    ponte()
      ?.previous()
      .then((valor) => {
        if (!cancelado) setAnterior(Option.getOrElse(decodeAnterior(valor), () => "erro" as const));
      })
      .catch(() => {
        if (!cancelado) setAnterior("erro");
      });
    return () => {
      cancelado = true;
    };
  }, []);

  if (anterior === null || (anterior !== "erro" && anterior.state === "unsupported")) return null;

  const porque = (razao: JocaGoBackFailure, detail: string) => {
    switch (razao) {
      case "changed":
        return gt`Things changed since this screen was opened. Open it again.`;
      case "backup":
        // O motivo vem do processo principal em inglês e entra dentro de uma frase já traduzida.
        return gt`Nothing changed: your data could not be copied. ${{ detail: textoDoEcra(detail) }}`;
      case "download":
        return gt`Nothing changed: the earlier version could not be fetched. ${{ detail }}`;
      case "install":
        return gt`The earlier version was not installed. ${{ detail }}`;
    }
  };

  const voltar = async (version: string) => {
    setConfirmar(false);
    setAVoltar(true);
    setFalha(null);
    const valor = await ponte()
      ?.goBack(version)
      .catch(() => null);
    const resultado = Option.getOrNull(decodeResultado(valor));
    // Sem falha, a app está a fechar para abrir a anterior.
    if (resultado !== null && resultado.failure === null) return;
    setAVoltar(false);
    setFalha(porque(resultado?.failure ?? "install", resultado?.detail ?? ""));
  };

  const descricao = () => {
    if (anterior === "erro") return gt`Could not check for an earlier version.`;
    switch (anterior.state) {
      case "none":
        return gt`There is no earlier version kept on this computer.`;
      case "missing-app":
        return gt`Version ${{ version: anterior.version }} is neither kept on this computer nor published.`;
      case "incompatible":
        return gt`Version ${{ version: anterior.version }} can't read your data: a newer version changed it. Nothing was touched.`;
      default:
        return gt`Version ${{ version: anterior.version }} opens in place of this one. Your data is copied first.`;
    }
  };
  const pronta = anterior !== "erro" && anterior.state === "ready" ? anterior.version : null;

  return (
    <>
      <SettingsRow
        title={gt`Previous version`}
        description={falha ?? descricao()}
        control={
          pronta === null ? undefined : (
            <Button
              size="sm"
              variant="outline"
              disabled={aVoltar}
              onClick={() => setConfirmar(true)}
            >
              {aVoltar ? gt`Going back…` : gt`Go back to version ${{ version: pronta }}`}
            </Button>
          )
        }
      />
      {pronta === null ? null : (
        <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Go back to version ${{ version: pronta }}?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {gt`The app closes and opens the earlier version. Your data is copied first; if the copy fails, nothing changes.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button type="button" variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button type="button" onClick={() => void voltar(pronta)}>
                {gt`Go back to version ${{ version: pronta }}`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </>
  );
}
