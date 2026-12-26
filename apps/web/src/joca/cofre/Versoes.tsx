// Joca Studio — as versões antigas: o que mudou, quando, e «Repor esta» (a atual fica como versão). A
// lista não traz valores; ver um pede a biometria, como o atual, e esconde-se sozinho.
import {
  JOCA_ENTRY_KINDS,
  JOCA_PERSONAL_FIELDS,
  JOCA_VERSION_CHANGES,
  readVaultContents,
  vaultContentsChanged,
} from "@t3tools/client-runtime/state/joca-cofre";
import type { JocaVaultItemRevealed, JocaVaultVersionedEntry } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { Fragment, useEffect, useState } from "react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";

import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { dataCurta } from "./datas";
import { lerVersoes, mostrarVersao, reporVersao } from "./rpc";

const MOSTRAR_MS = 30_000;

export function LinhaDasVersoes(props: { readonly podeMudar: boolean }) {
  const gt = useGT();
  const [entradas, setEntradas] = useState<ReadonlyArray<JocaVaultVersionedEntry> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads which entries changed from the server
  useEffect(() => {
    let atual = true;
    const parar = readVaultContents(
      () =>
        void lerVersoes().then((resultado) => {
          if (!atual) return;
          if (resultado._tag === "Success") {
            setEntradas(resultado.value.entries);
            setErro(null);
          } else setErro(resultado.error);
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, []);

  return (
    <>
      <SettingsRow
        title={gt`Old versions`}
        description={
          erro ??
          (entradas?.length === 0
            ? gt`Nothing has changed yet. When something does, the old value stays here.`
            : gt`What changed and when, with a way back.`)
        }
        control={
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={!entradas?.length}
            onClick={() => setAberto(true)}
          >
            {gt`See`}
          </Button>
        }
      />
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogPopup className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{gt`Old versions`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4 text-sm">
              {(entradas ?? []).map((entrada) => (
                <Entrada key={entrada.id} entrada={entrada} podeMudar={props.podeMudar} />
              ))}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function Entrada(props: {
  readonly entrada: JocaVaultVersionedEntry;
  readonly podeMudar: boolean;
}) {
  const m = useMessages();
  const { entrada } = props;
  return (
    <section className="flex flex-col gap-2">
      <div>
        <p className="wrap-anywhere font-medium" data-joca-sem-traducao>
          {entrada.name || entrada.site}
        </p>
        <p className="text-muted-foreground wrap-anywhere">
          {m(JOCA_ENTRY_KINDS[entrada.kind])}
          {entrada.site === "" ? null : <span data-joca-sem-traducao> · {entrada.site}</span>}
        </p>
      </div>
      {entrada.versions.map((versao) => (
        <Versao key={versao.version} id={entrada.id} versao={versao} podeMudar={props.podeMudar} />
      ))}
    </section>
  );
}

function Versao({
  id,
  versao,
  podeMudar,
}: {
  readonly id: string;
  readonly versao: JocaVaultVersionedEntry["versions"][number];
  readonly podeMudar: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [mostrado, setMostrado] = useState<JocaVaultItemRevealed | null>(null);
  const [aConfirmar, setAConfirmar] = useState(false);
  const [ocupada, setOcupada] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a shown value hides itself after a while
  useEffect(() => {
    if (mostrado === null) return;
    const prazo = setTimeout(() => setMostrado(null), MOSTRAR_MS);
    return () => clearTimeout(prazo);
  }, [mostrado]);

  const mostrar = async () => {
    if (mostrado !== null) return setMostrado(null);
    const resultado = await mostrarVersao({ id, version: versao.version });
    if (avisarSeFalhou(gt`Couldn't show it`, resultado) && resultado._tag === "Success") {
      setMostrado(resultado.value);
    }
  };

  const repor = async () => {
    setOcupada(true);
    const resultado = await reporVersao({ id, version: versao.version });
    setOcupada(false);
    setAConfirmar(false);
    if (avisarSeFalhou(gt`Couldn't restore that version`, resultado)) vaultContentsChanged();
  };

  return (
    <div className="flex flex-col gap-1 border-t pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="grow">
          {gt`Until ${{ date: dataCurta(versao.at) }}`}
          <span className="text-muted-foreground">
            {" · "}
            <span>{gt`then changed:`}</span>
            {versao.changed.map((o, i) => (
              <Fragment key={o}>
                {i === 0 ? " " : ", "}
                <span>{m(JOCA_VERSION_CHANGES[o])}</span>
              </Fragment>
            ))}
          </span>
        </p>
        <Button size="xs" type="button" variant="ghost-muted" onClick={() => void mostrar()}>
          {mostrado === null ? gt`Show` : gt`Hide`}
        </Button>
        <Button
          size="xs"
          type="button"
          variant="outline"
          disabled={!podeMudar || ocupada}
          onClick={() => setAConfirmar(true)}
        >
          {gt`Restore this one`}
        </Button>
      </div>
      {mostrado === null ? null : (
        <div className="font-mono break-all">
          {mostrado.secret === undefined ? null : <p data-joca-sem-traducao>{mostrado.secret}</p>}
          {mostrado.note === undefined ? null : (
            <p className="whitespace-pre-wrap" data-joca-sem-traducao>
              {mostrado.note}
            </p>
          )}
          {JOCA_PERSONAL_FIELDS.map(({ field, label }) =>
            mostrado.personal?.[field] === undefined ? null : (
              <p key={field}>
                <span>{m(label)}</span>:{" "}
                <span data-joca-sem-traducao>{mostrado.personal[field]}</span>
              </p>
            ),
          )}
        </div>
      )}
      {aConfirmar ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="grow">{gt`Go back to this one? The current one is kept as a version.`}</p>
          <Button size="xs" type="button" variant="outline" onClick={() => setAConfirmar(false)}>
            {gt`Cancel`}
          </Button>
          <Button size="xs" type="button" disabled={ocupada} onClick={() => void repor()}>
            {gt`Restore`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
