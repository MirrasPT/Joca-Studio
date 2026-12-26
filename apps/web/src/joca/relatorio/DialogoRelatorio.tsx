// Joca Studio — «Dizer que algo falhou». Sem destino configurado, o relatório guarda-se num ficheiro;
// nada é enviado.
import { useAtomValue } from "@effect/atom-react";
import {
  montarRelatorio,
  PARTES_DO_RELATORIO,
  type ParteDoRelatorio,
} from "@t3tools/client-runtime/joca/relatorio";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";
import { create } from "zustand";

import { APP_VERSION } from "../../branding";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { isElectron } from "../../env";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { downloadPlanAsTextFile } from "../../proposedPlan";
import { primaryServerConfigAtom } from "../../state/server";

const useRelatorio = create<{ readonly aberto: boolean }>(() => ({ aberto: false }));

export function abrirRelatorio(): void {
  useRelatorio.setState({ aberto: true });
}

function Conteudo() {
  const gt = useGT();
  const lingua = useLocale();
  const messages = useMessages();
  const computador = useAtomValue(primaryServerConfigAtom);
  const [descricao, setDescricao] = useState("");
  const [partes, setPartes] = useState(() => new Set<ParteDoRelatorio>(PARTES_DO_RELATORIO));
  const [data] = useState(() => new Date().toISOString().slice(0, 10));
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const nomes: Record<ParteDoRelatorio, string> = {
    app: gt`About this app`,
    computador: gt`About your computer`,
    agentes: gt`Agents and their state`,
  };
  const texto = montarRelatorio(
    {
      descricao,
      app: {
        versao: APP_VERSION,
        onde: isElectron ? gt`desktop app` : gt`browser`,
        aparelho: navigator.userAgent,
        lingua,
      },
      computador,
    },
    partes,
    data,
    messages,
  );
  const alternar = (parte: ParteDoRelatorio, incluir: boolean) =>
    setPartes((atuais) => {
      const seguintes = new Set(atuais);
      if (incluir) seguintes.add(parte);
      else seguintes.delete(parte);
      return seguintes;
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Report a problem`}</DialogTitle>
        <DialogDescription>
          {gt`Chat text, passwords and keys never go in. Nothing is sent: you save a file and give it to whoever helps you.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4 text-sm">
          <label className="flex flex-col gap-1.5">
            {gt`What happened?`}
            <Textarea
              rows={3}
              value={descricao}
              onChange={(event) => setDescricao(event.target.value)}
            />
          </label>
          <div className="flex flex-col gap-2">
            {PARTES_DO_RELATORIO.map((parte) => (
              <label key={parte} className="flex items-center gap-2">
                <Checkbox
                  checked={partes.has(parte)}
                  onCheckedChange={(incluir) => alternar(parte, incluir === true)}
                />
                {nomes[parte]}
              </label>
            ))}
          </div>
          <div className="flex flex-col gap-1.5">
            <p>{gt`This is everything that goes in the file:`}</p>
            <pre
              data-joca-sem-traducao
              tabIndex={0}
              className="max-h-48 overflow-auto rounded-lg border border-border bg-background p-3 text-xs break-words whitespace-pre-wrap"
            >
              {texto}
            </pre>
          </div>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button size="sm" variant="outline" onClick={() => copyToClipboard(texto, undefined)}>
          {isCopied ? gt`Copied` : gt`Copy`}
        </Button>
        <Button
          size="sm"
          onClick={() =>
            downloadPlanAsTextFile(`joca-studio-report-${data}.txt`, texto, "text/plain")
          }
        >
          {gt`Save to a file`}
        </Button>
      </DialogFooter>
    </>
  );
}

export function DialogoRelatorio() {
  const aberto = useRelatorio((estado) => estado.aberto);
  return (
    <Dialog open={aberto} onOpenChange={(aberto) => useRelatorio.setState({ aberto })}>
      <DialogPopup className="max-w-lg">{aberto ? <Conteudo /> : null}</DialogPopup>
    </Dialog>
  );
}
