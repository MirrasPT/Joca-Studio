// Joca Studio — a frase de recuperação: 12 palavras que se mostram uma vez e abrem as cópias noutra máquina.
// Vivem só no estado deste diálogo; fechá-lo desmonta-o e elas vão com ele.
import type { JocaRecoveryPhrase, JocaVaultStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { toastManager } from "~/components/ui/toast";

import { dataCurta } from "./datas";
import { confirmarFrase, criarFrase } from "./rpc";

export function LinhaDaFrase(props: {
  readonly status: JocaVaultStatus;
  readonly podeMudar: boolean;
  readonly onMudou: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const [aberto, setAberto] = useState(false);
  const { recovery, host } = props.status;
  if (recovery === null || recovery === undefined) {
    return (
      <SettingsRow
        title={gt`Recovery phrase`}
        description={
          host === null
            ? gt`Open the vault on this machine to create it.`
            : gt`Create it on the vault machine: ${{ name: host.label }}.`
        }
      />
    );
  }
  const criada = recovery.state === "ready";
  return (
    <>
      <SettingsRow
        title={gt`Recovery phrase`}
        description={
          recovery.confirmedAt !== null
            ? gt`Created on ${{ date: dataCurta(recovery.confirmedAt) }}. Only it opens the backups on another machine.`
            : gt`Not created yet. If the vault computer breaks, only this phrase gets your passwords back.`
        }
        control={
          <Button
            size="sm"
            type="button"
            variant={criada ? "outline" : "default"}
            disabled={!props.podeMudar}
            onClick={() => setAberto(true)}
          >
            {criada ? gt`Create a new one` : gt`Create phrase`}
          </Button>
        }
      />
      <Dialog open={aberto} onOpenChange={setAberto}>
        {aberto ? (
          <DialogoDaFrase
            substitui={criada}
            onFechar={() => setAberto(false)}
            onCriada={(status) => {
              setAberto(false);
              props.onMudou(status);
              toastManager.add({ type: "success", title: gt`Recovery phrase created` });
            }}
          />
        ) : null}
      </Dialog>
    </>
  );
}

function DialogoDaFrase(props: {
  readonly substitui: boolean;
  readonly onFechar: () => void;
  readonly onCriada: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const id = useId();
  const [frase, setFrase] = useState<JocaRecoveryPhrase | null>(null);
  const [aConfirmar, setAConfirmar] = useState(false);
  const [escritas, setEscritas] = useState<ReadonlyArray<string>>(["", "", ""]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const criar = async () => {
    setOcupado(true);
    setErro(null);
    const lingua = document.documentElement.lang.startsWith("pt") ? "pt" : "en";
    const resultado = await criarFrase(lingua);
    setOcupado(false);
    if (resultado._tag === "Success") setFrase(resultado.value);
    else setErro(resultado.error);
  };
  const confirmar = async () => {
    if (frase === null) return;
    setOcupado(true);
    setErro(null);
    const resultado = await confirmarFrase({ requestId: frase.requestId, words: escritas });
    setOcupado(false);
    if (resultado._tag === "Success") props.onCriada(resultado.value);
    else setErro(resultado.error);
  };

  return (
    <DialogPopup className="sm:max-w-lg">
      <form
        className="flex min-h-0 flex-col"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (frase === null) void criar();
          else if (aConfirmar) void confirmar();
          else setAConfirmar(true);
        }}
      >
        <DialogHeader>
          <DialogTitle>{gt`Recovery phrase`}</DialogTitle>
          <DialogDescription>
            {frase === null
              ? gt`You will see 12 words, only once. Write them on paper and keep it away from the computer. We can’t show them again.`
              : aConfirmar
                ? gt`To be sure you kept them, type these three words.`
                : gt`Write the 12 words on paper, in this order.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {frase === null && props.substitui ? (
              <p className="text-sm">
                {gt`Backups made from now on open only with the new phrase. Keep the old one for the backups you already have.`}
              </p>
            ) : null}
            {frase !== null && !aConfirmar ? (
              <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-joca-sem-traducao>
                {frase.words.map((palavra, indice) => (
                  // oxlint-disable-next-line react/no-array-index-key -- the position is the identity: a word may repeat
                  <li key={indice} className="flex gap-2 text-base">
                    <span className="w-6 text-right text-muted-foreground tabular-nums">
                      {indice + 1}
                    </span>
                    <span className="font-medium">{palavra}</span>
                  </li>
                ))}
              </ol>
            ) : null}
            {frase !== null && aConfirmar ? (
              <div className="grid gap-3 sm:grid-cols-3">
                {frase.confirm.map((posicao, indice) => (
                  <div key={posicao} className="flex flex-col gap-2">
                    <Label htmlFor={`${id}-${posicao}`}>{gt`Word ${{ number: posicao }}`}</Label>
                    <Input
                      id={`${id}-${posicao}`}
                      value={escritas[indice] ?? ""}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      disabled={ocupado}
                      onChange={(event) => {
                        const valor = event.target.value;
                        setErro(null);
                        setEscritas((antes) => antes.map((x, i) => (i === indice ? valor : x)));
                      }}
                    />
                  </div>
                ))}
              </div>
            ) : null}
            {erro === null ? null : (
              <p role="alert" className="text-destructive-foreground text-sm">
                {erro}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={ocupado}
            onClick={aConfirmar ? () => setAConfirmar(false) : props.onFechar}
          >
            {aConfirmar ? gt`See the words again` : gt`Cancel`}
          </Button>
          <Button type="submit" disabled={ocupado}>
            {frase === null
              ? gt`Show the words`
              : aConfirmar
                ? gt`Confirm phrase`
                : gt`I wrote them down`}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
