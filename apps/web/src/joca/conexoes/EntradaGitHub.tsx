// JOCA: CONEXOES — início de sessão do GitHub CLI por link + código, do browser de qualquer computador.
import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { toastManager } from "../../components/ui/toast";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { abrirLogin, acabarLogin } from "./rpc";

type Entrada =
  | { readonly fase: "a-comecar" }
  | {
      readonly fase: "pronto" | "a-acabar";
      readonly url: string;
      readonly codigo: string;
      readonly erro?: string;
    }
  | { readonly fase: "falhou"; readonly erro: string };

export function useEntradaGitHub(depois: () => void) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [entrada, setEntrada] = useState<Entrada | null>(null);
  // Counts attempts, so a result that lands after a close or a restart changes nothing.
  const tentativa = useRef(0);

  const fechar = () => {
    tentativa.current += 1;
    setEntrada(null);
  };
  const comecar = async () => {
    const atual = ++tentativa.current;
    setEntrada({ fase: "a-comecar" });
    const resultado = await abrirLogin({ cli: "gh" });
    if (atual !== tentativa.current) return;
    if (resultado._tag !== "Success") {
      setEntrada({ fase: "falhou", erro: resultado.error });
    } else if (!resultado.value.authorizationUrl || !resultado.value.userCode) {
      setEntrada({ fase: "falhou", erro: gt`Start the sign-in again.` });
    } else {
      setEntrada({
        fase: "pronto",
        url: resultado.value.authorizationUrl,
        codigo: resultado.value.userCode,
      });
    }
  };
  const acabar = async (url: string, codigo: string) => {
    const atual = tentativa.current;
    setEntrada({ fase: "a-acabar", url, codigo });
    const resultado = await acabarLogin({ cli: "gh" });
    if (atual !== tentativa.current) return;
    if (resultado._tag !== "Success") {
      setEntrada({ fase: "pronto", url, codigo, erro: resultado.error });
      return;
    }
    fechar();
    depois();
    toastManager.add({ type: "success", title: gt`Signed in to GitHub` });
  };

  const pronto = entrada !== null && (entrada.fase === "pronto" || entrada.fase === "a-acabar");
  const erro = entrada === null ? undefined : "erro" in entrada ? entrada.erro : undefined;

  const dialogo = (
    <Dialog
      open={entrada !== null}
      onOpenChange={(aberto) => {
        if (!aberto) fechar();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{gt`Sign in to GitHub`}</DialogTitle>
          <DialogDescription>
            <T>
              Open the GitHub page on any computer, type this code and approve. Then press Finish
              sign-in.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {entrada?.fase === "a-comecar" ? (
            <p className="text-sm text-muted-foreground">
              <T>Starting the sign-in…</T>
            </p>
          ) : null}
          {pronto ? (
            <div className="grid gap-4">
              <div className="flex items-center gap-2">
                <code
                  className="rounded-md border px-3 py-1.5 font-mono text-lg tracking-widest"
                  data-joca-sem-traducao
                >
                  {entrada.codigo}
                </code>
                <Button variant="ghost" size="sm" onClick={() => copyToClipboard(entrada.codigo)}>
                  {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                  <T>Copy code</T>
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void ensureLocalApi().shell.openExternal(entrada.url)}
                >
                  <ExternalLinkIcon aria-hidden />
                  <T>Open sign-in page</T>
                </Button>
                <code className="self-center break-all font-mono text-xs" data-joca-sem-traducao>
                  {entrada.url}
                </code>
              </div>
            </div>
          ) : null}
          {erro === undefined ? null : (
            <p role="alert" className="mt-3 text-sm text-destructive-foreground">
              {erro}
            </p>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={fechar}>
            <T>Cancel</T>
          </Button>
          {entrada?.fase === "falhou" ? (
            <Button onClick={() => void comecar()}>
              <T>Try again</T>
            </Button>
          ) : (
            <Button
              disabled={!pronto || entrada.fase === "a-acabar"}
              onClick={() => {
                if (pronto) void acabar(entrada.url, entrada.codigo);
              }}
            >
              <T>Finish sign-in</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );

  return { comecar, dialogo };
}
