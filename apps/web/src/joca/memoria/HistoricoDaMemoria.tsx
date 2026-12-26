import { memoryVersionChanges } from "@t3tools/client-runtime/state/joca-memoria";
import type { JocaMemoryHistory, JocaMemorySnapshot, JocaMemoryVersion } from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { useState } from "react";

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
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import type { Resultado } from "../assistente/avisos/rpc";
import {
  type AlvoDaMemoria,
  apagarVersao,
  largarPorJuntar,
  lerHistorico,
  naoESegredo,
  reporVersao,
} from "../assistente/memoria/rpc";
import { TextoTapado } from "./TextoTapado";

/** The versions a memory had, and the facts that were left out of it. */
export function HistoricoDaMemoria(props: {
  readonly alvo: AlvoDaMemoria;
  readonly agora: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly onReposta: (snapshot: JocaMemorySnapshot) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [lido, setLido] = useState<Resultado<JocaMemoryHistory> | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [aRepor, setARepor] = useState(false);
  const [apagarTodos, setApagarTodos] = useState(false);
  const [aApagar, setAApagar] = useState<{
    readonly id: string;
    /** One fact that looks like a password, and not a version of the memory. */
    readonly deFora: boolean;
  } | null>(null);
  const gt = useGT();

  const repor = async (id: string) => {
    setARepor(true);
    const resultado = await reporVersao(props.alvo, id);
    setARepor(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    props.onReposta(resultado.value);
    setAberto(false);
  };

  const responder = async (pedido: Promise<Resultado<JocaMemorySnapshot>>) => {
    setARepor(true);
    const resultado = await pedido;
    if (resultado._tag === "Success") {
      props.onReposta(resultado.value);
      setLido(await lerHistorico(props.alvo));
    } else setFalha(resultado.error);
    setARepor(false);
  };

  const apagar = async ([id, ...outros]: ReadonlyArray<string>) => {
    if (id !== undefined) await responder(largarPorJuntar(props.alvo, id, outros));
  };

  const apagarAnterior = async (id: string) => {
    setARepor(true);
    const resultado = await apagarVersao(props.alvo, id);
    if (resultado._tag === "Success") setLido(resultado);
    else setFalha(resultado.error);
    setARepor(false);
    setAApagar(null);
  };

  const versoes = lido?._tag === "Success" ? lido.value : { previous: [], replaced: [] };
  const mostrar = (versao: JocaMemoryVersion, deFora: boolean) => (
    <Versao
      key={versao.id}
      versao={versao}
      deFora={deFora}
      agora={props.agora}
      disabled={aRepor}
      onRepor={() => void repor(versao.id)}
      onApagar={() =>
        deFora && versao.secret !== true
          ? void apagar([versao.id])
          : setAApagar({ id: versao.id, deFora })
      }
      onNormal={() => void responder(naoESegredo(props.alvo, versao.id))}
    />
  );
  return (
    <Dialog
      open={aberto}
      onOpenChange={(abrir) => {
        setAberto(abrir);
        if (!abrir) return;
        setFalha(null);
        setLido(null);
        void lerHistorico(props.alvo).then(setLido);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="xs" disabled={props.disabled} />}>
        <T>Earlier versions</T>
      </DialogTrigger>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Earlier versions</T>
          </DialogTitle>
          <DialogDescription>
            <T>Going back keeps the version you have now in this list.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-5">
            {lido === null ? <Spinner size="md" /> : null}
            {falha === null && lido?._tag !== "Failure" ? null : (
              <p role="alert" className="text-sm whitespace-pre-wrap text-destructive-foreground">
                {falha ?? (lido?._tag === "Failure" ? lido.error : null)}
              </p>
            )}
            {versoes.replaced.length === 0 ? null : (
              <section className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">
                    {gt`Facts left out: ${{ count: versoes.replaced.length }}`}
                  </h3>
                  {versoes.replaced.length < 2 ? null : (
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={aRepor}
                      onClick={() => setApagarTodos(true)}
                    >
                      <T>Delete all</T>
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Changed on two machines at once, where the one with more changes stayed, turned
                    down by you, or gone from the linked folder's file.
                  </T>
                </p>
                {versoes.replaced.some(({ secret }) => secret === true) ? (
                  <p className="text-xs text-muted-foreground">
                    <T>
                      The covered ones look like a password. No agent sees them, and nothing is
                      deleted until you say. Once you say one is not a password and bring it back,
                      agents see that exact text.
                    </T>
                  </p>
                ) : null}
                <ul className="flex flex-col gap-2">
                  {versoes.replaced.map((versao) => mostrar(versao, true))}
                </ul>
              </section>
            )}
            {versoes.previous.length === 0 ? null : (
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-medium">
                  <T>Before</T>
                </h3>
                <ul className="flex flex-col gap-2">
                  {versoes.previous.map((versao) => mostrar(versao, false))}
                </ul>
              </section>
            )}
            {lido?._tag === "Success" && versoes.previous.length + versoes.replaced.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>Nothing here yet.</T>
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <AlertDialog open={apagarTodos} onOpenChange={setApagarTodos}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {gt`Delete the ${{ count: versoes.replaced.length }} facts left out?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>They are deleted for good, on your other machines too. This can't be undone.</T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" disabled={aRepor} />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                variant="destructive"
                disabled={aRepor}
                onClick={() =>
                  void apagar(versoes.replaced.map(({ id }) => id)).then(() =>
                    setApagarTodos(false),
                  )
                }
              >
                <T>Delete all</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
        <AlertDialog open={aApagar !== null} onOpenChange={(open) => !open && setAApagar(null)}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {aApagar?.deFora === true ? gt`Delete this entry?` : gt`Delete this version?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {aApagar?.deFora === true
                  ? gt`It is deleted for good, on your other machines too. This can't be undone.`
                  : gt`It is deleted for good on this machine. This can't be undone.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" disabled={aRepor} />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                variant="destructive"
                disabled={aRepor}
                onClick={() => {
                  if (aApagar === null) return;
                  if (aApagar.deFora) void apagar([aApagar.id]).then(() => setAApagar(null));
                  else void apagarAnterior(aApagar.id);
                }}
              >
                {aApagar?.deFora === true ? gt`Delete for good` : gt`Delete`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </DialogPopup>
    </Dialog>
  );
}

function Versao(props: {
  readonly versao: JocaMemoryVersion;
  /** One fact that lost its place, and not the whole memory. */
  readonly deFora: boolean;
  readonly agora: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly onRepor: () => void;
  readonly onApagar: () => void;
  readonly onNormal: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { brings, takes } = memoryVersionChanges(props.versao, props.agora, props.deFora);
  const tapada = props.versao.secret === true;
  const quando = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(Date.parse(props.versao.updatedAt));
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 flex-col text-xs text-muted-foreground">
          {/* Each in its own element: two bare texts make one line, stuck together. */}
          <span>{quando}</span>
          {props.versao.reason === "gone-from-file" ? (
            <span>
              <T>No longer in the file</T>
            </span>
          ) : null}
        </span>
        <div className="flex flex-wrap gap-1">
          {tapada ? (
            <Button variant="ghost" size="xs" disabled={props.disabled} onClick={props.onNormal}>
              <T>Not a password</T>
            </Button>
          ) : null}
          <Button variant="ghost" size="xs" disabled={props.disabled} onClick={props.onApagar}>
            {props.deFora ? <T>Delete for good</T> : <T>Delete this version</T>}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={props.disabled || brings.length + takes.length === 0}
            aria-label={
              props.deFora
                ? gt({ context: "puts a fact back in the memory" })`Bring back`
                : gt`Go back to ${{ when: quando }}`
            }
            onClick={props.onRepor}
          >
            {props.deFora ? (
              <T context="puts a fact back in the memory">Bring back</T>
            ) : (
              <T>Go back to this one</T>
            )}
          </Button>
        </div>
      </div>
      {brings.length + takes.length === 0 ? (
        <p className="text-muted-foreground">
          <T>The same as now.</T>
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {brings.map((texto) => (
            <li key={`+${texto}`} className="flex gap-2 wrap-anywhere whitespace-pre-wrap">
              <span className="shrink-0 text-xs text-muted-foreground">
                <T>Brings back</T>
              </span>
              <span data-joca-sem-traducao>{tapada ? <TextoTapado texto={texto} /> : texto}</span>
            </li>
          ))}
          {takes.map((texto) => (
            <li
              key={`-${texto}`}
              className="flex gap-2 wrap-anywhere whitespace-pre-wrap text-muted-foreground"
            >
              <span className="shrink-0 text-xs">
                <T>Takes out</T>
              </span>
              <span data-joca-sem-traducao>{texto}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
