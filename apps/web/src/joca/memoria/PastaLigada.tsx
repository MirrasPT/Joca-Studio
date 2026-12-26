import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaMemoryFolderMode,
  JocaMemoryFolderResult,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog";
import { Label } from "../../components/ui/label";
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { correrEm, type Resultado } from "../assistente/avisos/rpc";
import { largarPorJuntar, reporVersao } from "../assistente/memoria/rpc";
import { CampoDaPasta } from "./CampoDaPasta";
import { memoryCommands } from "./comandos";
import { memorySync } from "./sincronizar";

/** A folder the person already keeps, as part of the memory about them. */
export function PastaLigada({
  environmentId,
  onMudada,
}: {
  readonly environmentId: EnvironmentId;
  readonly onMudada: () => void;
}) {
  const gt = useGT();
  const podeMudar = useAtomValue(memoryCommands.folderSet.permissionAtom(environmentId));
  const local = useAtomValue(localEnvironmentIdAtom);
  const [lida, setLida] = useState<Resultado<JocaMemoryFolderResult> | null>(null);
  const [aberto, setAberto] = useState(false);
  const [path, setPath] = useState("");
  const [mode, setMode] = useState<JocaMemoryFolderMode>("read");
  const [ocupado, setOcupado] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the linked folder from the server when the page opens
  useEffect(() => {
    let atual = true;
    void correrEm(environmentId, memoryCommands.folderRead, {}).then((resultado) => {
      if (atual) setLida(resultado);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  const ligar = async (folder: { path: string; mode: JocaMemoryFolderMode } | null) => {
    setOcupado(true);
    setFalha(null);
    const resultado = await correrEm(environmentId, memoryCommands.folderSet, { folder });
    setOcupado(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    setLida(resultado);
    setAberto(false);
    void memorySync.run();
  };
  const pedir = async (pedido: Promise<Resultado<JocaMemoryFolderResult>>) => {
    setOcupado(true);
    setFalha(null);
    const resultado = await pedido;
    setOcupado(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    setLida(resultado);
    void memorySync.run();
  };
  const decidir = async (acao: typeof reporVersao, id: string) => {
    setOcupado(true);
    setFalha(null);
    const resultado = await acao({ environmentId, scope: { type: "global" } }, id);
    setOcupado(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    setLida(await correrEm(environmentId, memoryCommands.folderRead, {}));
    onMudada();
  };
  const folder = lida?._tag === "Success" ? lida.value.folder : null;
  const gone = folder?.gone ?? [];
  const estado =
    folder === null
      ? null
      : folder.state === "missing"
        ? gt`The folder isn't there now. The memory goes on without it, and picks it up when it comes back.`
        : folder.state === "too-long"
          ? gt`What is in ${{ file: folder.file }} and what the app remembers don't fit together, so neither was changed. Shorten one of them and try again.`
          : folder.state === "empty"
            ? gt`The file ${{ file: folder.file }} is empty or gone. The memory is still in the app. Did you delete it?`
            : folder.state === "no-answer"
              ? gt`The folder isn't answering. Agents go on with what was last read from it.`
              : folder.state === "unreadable"
                ? gt`The file ${{ file: folder.file }} can't be read now, so the app writes nothing there. What is new stays in the app.`
                : folder.mode === "read"
                  ? gt`Agents read it. The app never changes anything in it.`
                  : gt`Agents read it. The app keeps a copy of the memory about you there, in ${{ file: folder.file }}, and touches nothing else.`;

  return (
    <SettingsRow
      id="joca-memoria-pasta"
      title={gt`Folder of yours`}
      description={
        folder === null
          ? gt`Already keep notes for your agents in a folder? Link it and they read it too. The app works the same without it.`
          : estado
      }
      status={
        folder === null ? (
          lida?._tag === "Failure" ? (
            lida.error
          ) : null
        ) : (
          <span className="font-mono text-xs wrap-anywhere" data-joca-sem-traducao>
            {folder.path}
          </span>
        )
      }
      control={
        <div className="flex gap-2">
          {folder === null ? null : (
            <Button
              size="xs"
              variant="outline"
              disabled={!podeMudar || ocupado}
              onClick={() => void ligar(null)}
            >
              <T context="stops using a linked folder, without touching it">Unlink</T>
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            disabled={!podeMudar || ocupado || lida === null}
            onClick={() => {
              setPath(folder?.path ?? "");
              setMode(folder?.mode ?? "read");
              setFalha(null);
              setAberto(true);
            }}
          >
            {folder === null ? <T>Link a folder</T> : <T>Change</T>}
          </Button>
        </div>
      }
    >
      {folder === null || folder.state === "ok" ? null : (
        <div className="flex flex-wrap gap-2 pt-2">
          {folder.state === "empty" ? (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={!podeMudar || ocupado}
                onClick={() =>
                  void pedir(correrEm(environmentId, memoryCommands.folderSettle, { keep: "app" }))
                }
              >
                <T>Write the memory there again</T>
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={!podeMudar || ocupado}
                onClick={() =>
                  void pedir(correrEm(environmentId, memoryCommands.folderSettle, { keep: "file" }))
                }
              >
                <T>Empty the memory too</T>
              </Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={ocupado}
              onClick={() => void pedir(correrEm(environmentId, memoryCommands.folderRead, {}))}
            >
              <T>Try again</T>
            </Button>
          )}
          {folder.apart === undefined ? null : <AsDuasVersoes {...folder.apart} />}
        </div>
      )}
      {gone.length === 0 ? null : (
        <section className="flex flex-col gap-2 pt-3">
          <h4 className="text-sm font-medium">
            {gt`No longer in the file: ${{ count: gone.length }}`}
          </h4>
          <p className="text-xs text-muted-foreground">
            <T>Agents here no longer get them. They stay in this list until you choose.</T>
          </p>
          <ul className="flex flex-col divide-y divide-border">
            {gone.map(({ id, text }) => (
              <li key={id} className="flex flex-col gap-2 py-2 text-sm">
                <p className="whitespace-pre-wrap wrap-anywhere" data-joca-sem-traducao>
                  {text}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!podeMudar || ocupado}
                    onClick={() => void decidir(reporVersao, id)}
                  >
                    <T context="puts a fact back in the memory">Bring back</T>
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!podeMudar || ocupado}
                    onClick={() => void decidir(largarPorJuntar, id)}
                  >
                    <T>Delete for good</T>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {falha === null || aberto ? null : (
        <p role="alert" className="pt-2 text-sm text-destructive-foreground">
          {falha}
        </p>
      )}
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogPopup className="max-w-lg">
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (path.trim() !== "") void ligar({ path: path.trim(), mode });
            }}
          >
            <DialogHeader>
              <DialogTitle>
                <T>Link a folder</T>
              </DialogTitle>
              <DialogDescription>
                <T>It stays yours, where it is. Unlinking it later leaves it as it was.</T>
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-5">
                <CampoDaPasta
                  rotulo={gt`Folder`}
                  valor={path}
                  onChange={setPath}
                  nestaMaquina={environmentId === local}
                />
                <RadioGroup
                  value={mode}
                  onValueChange={(novo) => setMode(novo === "write" ? "write" : "read")}
                >
                  <Label className="items-start">
                    <Radio value="read" className="mt-0.5" />
                    <span className="flex flex-col gap-0.5">
                      <T>Only read</T>
                      <span className="text-xs font-normal text-muted-foreground">
                        <T>Nothing in the folder is ever changed.</T>
                      </span>
                    </span>
                  </Label>
                  <Label className="items-start">
                    <Radio value="write" className="mt-0.5" />
                    <span className="flex flex-col gap-0.5">
                      <T>Read and write</T>
                      <span className="text-xs font-normal text-muted-foreground">
                        <T>
                          The app keeps one file of its own there with the memory about you. If you
                          edit that file, the memory follows.
                        </T>
                      </span>
                    </span>
                  </Label>
                </RadioGroup>
                {falha === null ? null : (
                  <p role="alert" className="text-sm text-destructive-foreground">
                    {falha}
                  </p>
                )}
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAberto(false)}>
                <T>Cancel</T>
              </Button>
              <Button type="submit" disabled={ocupado || path.trim() === ""}>
                <T>Link</T>
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </SettingsRow>
  );
}

function AsDuasVersoes(props: { readonly app: string; readonly file: string }) {
  const gt = useGT();
  return (
    <Dialog>
      <DialogTrigger render={<Button size="xs" variant="outline" />}>
        <T>See both versions</T>
      </DialogTrigger>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>The two versions</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-5 sm:grid-cols-2">
            {[
              { titulo: gt`In the app`, texto: props.app },
              { titulo: gt`In your file`, texto: props.file },
            ].map(({ titulo, texto }) => (
              <section key={titulo} className="flex min-w-0 flex-col gap-2">
                <h3 className="text-sm font-medium">{titulo}</h3>
                <p
                  data-joca-sem-traducao
                  className="text-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground"
                >
                  {texto === "" ? gt`Nothing here yet.` : texto}
                </p>
              </section>
            ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
